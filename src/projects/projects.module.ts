import { EventEmitter2 } from '@nestjs/event-emitter';
import { Events } from '../events';
import { Body, Controller, Delete, Get, HttpCode, Module, Param, Patch, Post } from '@nestjs/common';
import { Allow } from 'class-validator';
import { CurrentUser } from '../auth/auth.guard';
import { changes, color, day, fail, tagList, trimmed } from '../common/util';
import { projectsJson } from '../library/serialize';
import { PermissionsService, type User } from '../permissions/permissions.service';
import { DbService, accessChanged, nextSeq, tombstone } from '../prisma/db.service';

export const STATUSES = ['planning', 'shooting', 'editing', 'review', 'delivered', 'archived'];

class ProjectDto {
  @Allow() name?: unknown; @Allow() status?: unknown; @Allow() startsOn?: unknown; @Allow() dueOn?: unknown;
  @Allow() description?: unknown; @Allow() color?: unknown; @Allow() tags?: unknown; @Allow() teamId?: unknown; @Allow() clientId?: unknown;
}
const fields = (b: ProjectDto) => ({ name: trimmed(b.name, 120) || undefined,
  status: STATUSES.includes(b.status as string) ? b.status as string : undefined, startsOn: day(b.startsOn), dueOn: day(b.dueOn),
  description: trimmed(b.description, 8000), color: color(b.color), tags: tagList(b.tags) });

@Controller('api/projects')
export class ProjectsController {
  constructor(private readonly db: DbService, private readonly perms: PermissionsService, private readonly events: EventEmitter2) {}

  private async row(id: string) {
    const p = await this.db.project.findUnique({ where: { id } });
    if (!p) throw fail(404, 'Project not found');
    return p;
  }
  private async team(id: unknown) {
    const t = await this.db.team.findUnique({ where: { id: String(id ?? '') } });
    if (!t) throw fail(404, 'Team not found');
    return t;
  }
  private async checkClient(id: unknown) {
    if (id && !await this.db.client.findUnique({ where: { id: String(id) } })) throw fail(404, 'Client not found');
  }
  private async out(id: string) { return (await projectsJson(this.db, [await this.row(id)]))[0]; }

  @Get()
  async list(@CurrentUser() user: User) {
    return projectsJson(this.db, await this.db.project.findMany({ where: this.perms.projectWhere(user), orderBy: { name: 'asc' } }));
  }

  @Post() @HttpCode(200)
  async create(@CurrentUser() user: User, @Body() b: ProjectDto) {
    const f = fields(b);
    if (!f.name) throw fail(400, 'Project name required');
    const team = await this.team(b.teamId);
    await this.perms.require(user, 'project.manage', { teamId: team.id });
    await this.checkClient(b.clientId);
    const p = await this.db.tx(async (tx) => tx.project.create({ data: { name: f.name!, clientId: b.clientId ? String(b.clientId) : null,
      teamId: team.id, status: f.status ?? 'planning', startsOn: f.startsOn ?? null, dueOn: f.dueOn ?? null, description: f.description ?? '',
      color: f.color ?? null, tags: f.tags ?? [], seq: await nextSeq(tx) } }));
    this.events.emit(Events.projectCreated, { projectId: p.id, userId: user.id });
    return this.out(p.id);
  }

  @Patch(':id')
  async update(@CurrentUser() user: User, @Param('id') id: string, @Body() b: ProjectDto) {
    const p = await this.row(id);
    await this.perms.require(user, 'project.manage', { teamId: p.teamId });
    const moves = b.teamId !== undefined && b.teamId !== p.teamId;
    if (moves) await this.perms.require(user, 'project.manage', { teamId: (await this.team(b.teamId)).id });
    if (b.clientId !== undefined) await this.checkClient(b.clientId);
    const data = changes({ ...fields(b), clientId: b.clientId === undefined ? undefined : b.clientId ? String(b.clientId) : null,
      teamId: moves ? String(b.teamId) : undefined });
    await this.db.tx(async (tx) => {
      await tx.project.update({ where: { id: p.id }, data: { ...data, seq: await nextSeq(tx) } });
      if (moves) await accessChanged(tx);
    });
    if (data.status && data.status !== p.status) this.events.emit(Events.projectStatus, { projectId: p.id, from: p.status, to: data.status, userId: user.id });
    return this.out(p.id);
  }

  @Delete(':id') @HttpCode(204)
  async remove(@CurrentUser() user: User, @Param('id') id: string) {
    const p = await this.row(id);
    await this.perms.require(user, 'project.manage', { teamId: p.teamId });
    await this.db.tx(async (tx) => {
      await tx.shoot.updateMany({ where: { projectId: p.id }, data: { projectId: null, seq: await nextSeq(tx) } }); // back to the Inbox
      await tx.project.delete({ where: { id: p.id } });
      await tombstone(tx, 'project', p.id);
      await accessChanged(tx);
    });
  }
}

@Module({ controllers: [ProjectsController] })
export class ProjectsModule {}
