import { Body, Controller, Delete, Get, HttpCode, Module, Param, Patch, Post, Query } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Allow } from 'class-validator';
import { CurrentUser } from '../auth/auth.guard';
import { day, fail, str } from '../common/util';
import { Events } from '../events';
import type { Task } from '../generated/prisma/client';
import { PermissionsService, type User } from '../permissions/permissions.service';
import { DbService } from '../prisma/db.service';

export const TASK_STATUSES = ['todo', 'doing', 'review', 'done'] as const;
class TaskDto {
  @Allow() projectId?: unknown; @Allow() title?: unknown; @Allow() notes?: unknown; @Allow() status?: unknown; @Allow() position?: unknown;
  @Allow() assigneeId?: unknown; @Allow() dueOn?: unknown; @Allow() assetId?: unknown; @Allow() timecode?: unknown;
}

const json = (t: Task) => ({ id: t.id, projectId: t.projectId, title: t.title, notes: t.notes, status: t.status, position: t.position,
  assigneeId: t.assigneeId, dueOn: t.dueOn, shootId: t.shootId, assetId: t.assetId, timecode: t.timecode, createdBy: t.createdById,
  createdAt: t.createdAt.toISOString(), updatedAt: t.updatedAt.toISOString() });

/** Project boards: tasks in four columns. Anyone on the team sees them; editors and up change them. */
@Controller('api/tasks')
export class TasksController {
  constructor(private readonly db: DbService, private readonly perms: PermissionsService, private readonly events: EventEmitter2) {}

  private async project(user: User, id: unknown, edit: boolean) {
    const p = typeof id === 'string' ? await this.db.project.findFirst({ where: { AND: [{ id }, this.perms.projectWhere(user)] } }) : null;
    if (!p) throw fail(404, 'Project not found');
    if (edit) await this.perms.require(user, 'team.edit', { teamId: p.teamId });
    return p;
  }

  /** Assignees must be on the project's team (or be an admin). */
  private async assignee(teamId: string, v: unknown) {
    if (v === undefined) return undefined;
    if (v === null || v === '') return null;
    const id = String(v);
    const ok = await this.db.user.count({ where: { id, active: true, OR: [{ role: 'admin' }, { teams: { some: { teamId } } }] } });
    if (!ok) throw fail(400, 'Assign someone from this project’s team');
    return id;
  }

  private fields(b: TaskDto) {
    const status = b.status === undefined ? undefined : TASK_STATUSES.includes(b.status as never) ? (b.status as string) : null;
    if (status === null) throw fail(400, 'Status must be todo, doing, review or done');
    const due = b.dueOn === undefined ? undefined : day(b.dueOn);
    if (b.dueOn !== undefined && b.dueOn !== null && b.dueOn !== '' && !due) throw fail(400, 'Due date must look like 2026-12-20');
    const position = b.position === undefined ? undefined : Number(b.position);
    if (position !== undefined && !Number.isFinite(position)) throw fail(400, 'Position must be a number');
    return { title: str(b.title, 200)?.trim(), notes: str(b.notes, 8000), status, dueOn: b.dueOn === '' ? null : due, position };
  }

  @Get()
  async list(@CurrentUser() user: User, @Query('projectId') projectId?: string, @Query('assignee') assignee?: string) {
    const projects = await this.db.project.findMany({ where: { AND: [this.perms.projectWhere(user), projectId ? { id: projectId } : {}] }, select: { id: true } });
    const rows = await this.db.task.findMany({ where: { projectId: { in: projects.map((p) => p.id) }, ...(assignee === 'me' ? { assigneeId: user.id } : {}) },
      orderBy: [{ status: 'asc' }, { position: 'asc' }, { createdAt: 'asc' }] });
    return rows.map(json);
  }

  @Post() @HttpCode(200)
  async create(@CurrentUser() user: User, @Body() b: TaskDto) {
    let projectId = b.projectId, shootId: string | null = null, assetId: string | null = null;
    // A task about a clip: the clip's shoot decides the project.
    if (typeof b.assetId === 'string') {
      const a = await this.db.asset.findUnique({ where: { id: b.assetId }, include: { shoot: true } });
      if (!a) throw fail(404, 'Clip not found');
      await this.perms.require(user, 'shoot.view', { shoot: a.shoot });
      if (!a.shoot.projectId) throw fail(400, 'File this shoot into a project first, then make tasks about it');
      projectId = a.shoot.projectId; shootId = a.shootId; assetId = a.id;
    }
    const p = await this.project(user, projectId, true);
    const f = this.fields(b);
    if (!f.title) throw fail(400, 'Give the task a title');
    const assigneeId = await this.assignee(p.teamId, b.assigneeId) ?? null;
    const last = await this.db.task.aggregate({ where: { projectId: p.id, status: f.status ?? 'todo' }, _max: { position: true } });
    const t = await this.db.task.create({ data: { projectId: p.id, title: f.title, notes: f.notes ?? '', status: f.status ?? 'todo',
      position: f.position ?? (last._max.position ?? 0) + 1, assigneeId, dueOn: f.dueOn ?? null, shootId, assetId,
      timecode: b.timecode == null ? null : Math.max(0, Number(b.timecode) || 0), createdById: user.id } });
    this.events.emit(Events.taskChanged, { taskId: t.id, projectId: p.id, userId: user.id, change: 'created', assigneeId });
    return json(t);
  }

  @Patch(':id')
  async update(@CurrentUser() user: User, @Param('id') id: string, @Body() b: TaskDto) {
    const t = await this.db.task.findUnique({ where: { id } });
    if (!t) throw fail(404, 'Task not found');
    const p = await this.project(user, t.projectId, true);
    const f = this.fields(b);
    if (b.title !== undefined && !f.title) throw fail(400, 'Give the task a title');
    const assigneeId = await this.assignee(p.teamId, b.assigneeId);
    const out = await this.db.task.update({ where: { id }, data: { ...f, assigneeId } });
    if (f.status === 'done' && t.status !== 'done') this.events.emit(Events.taskChanged, { taskId: id, projectId: p.id, userId: user.id, change: 'done' });
    if (assigneeId && assigneeId !== t.assigneeId) this.events.emit(Events.taskChanged, { taskId: id, projectId: p.id, userId: user.id, change: 'assigned', assigneeId });
    return json(out);
  }

  @Delete(':id') @HttpCode(204)
  async remove(@CurrentUser() user: User, @Param('id') id: string) {
    const t = await this.db.task.findUnique({ where: { id } });
    if (!t) throw fail(404, 'Task not found');
    await this.project(user, t.projectId, true);
    await this.db.task.delete({ where: { id } });
  }
}

@Module({ controllers: [TasksController] })
export class TasksModule {}
