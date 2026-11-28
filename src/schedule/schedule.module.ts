import { Body, Controller, Delete, Get, HttpCode, Module, Param, Patch, Post, Query } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Allow } from 'class-validator';
import { CurrentUser } from '../auth/auth.guard';
import { day, fail, str } from '../common/util';
import { Events } from '../events';
import type { ShootDay } from '../generated/prisma/client';
import { PermissionsService, type User } from '../permissions/permissions.service';
import { DbService } from '../prisma/db.service';

class DayDto {
  @Allow() projectId?: unknown; @Allow() date?: unknown; @Allow() title?: unknown; @Allow() callTime?: unknown; @Allow() wrapTime?: unknown;
  @Allow() location?: unknown; @Allow() address?: unknown; @Allow() notes?: unknown; @Allow() crew?: unknown; @Allow() gear?: unknown; @Allow() shots?: unknown;
}
type Crew = { userId: string | null; name: string; role: string; call: string | null };
type Gear = { item: string; who: string | null; packed: boolean };
type Shot = { shot: string; camera: string | null; lens: string | null; time: string | null; notes: string | null; done: boolean };

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const time = (v: unknown, what: string) => {
  if (v === undefined) return undefined;
  if (v === null || v === '') return null;
  if (typeof v !== 'string' || !TIME.test(v)) throw fail(400, `${what} must look like 07:30`);
  return v;
};
const text = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
const rows = <T>(v: unknown, max: number, map: (x: Record<string, unknown>) => T | null): T[] | undefined => {
  if (v === undefined) return undefined;
  if (!Array.isArray(v)) throw fail(400, 'Lists must be arrays');
  return v.slice(0, max).map((x) => (x && typeof x === 'object' ? map(x as Record<string, unknown>) : null)).filter((x): x is T => x !== null);
};

/** Shoot days and their call sheets. Everyone on the project's team sees them; editors and up plan them. */
@Controller('api/schedule')
export class ScheduleController {
  constructor(private readonly db: DbService, private readonly perms: PermissionsService, private readonly events: EventEmitter2) {}

  private async project(user: User, id: unknown, edit: boolean) {
    const p = typeof id === 'string' ? await this.db.project.findFirst({ where: { AND: [{ id }, this.perms.projectWhere(user)] } }) : null;
    if (!p) throw fail(404, 'Project not found');
    if (edit) await this.perms.require(user, 'team.edit', { teamId: p.teamId });
    return p;
  }

  private fields(b: DayDto) {
    const date = b.date === undefined ? undefined : day(b.date);
    if (b.date !== undefined && !date) throw fail(400, 'Date must look like 2026-12-04');
    return {
      date: date ?? undefined, title: str(b.title, 120)?.trim(), callTime: time(b.callTime, 'Call time'), wrapTime: time(b.wrapTime, 'Wrap time'),
      location: str(b.location, 200), address: str(b.address, 500), notes: str(b.notes, 8000),
      crew: rows<Crew>(b.crew, 60, (x) => { const name = text(x.name, 80); return name ? { userId: text(x.userId, 64), name, role: text(x.role, 60) ?? '', call: time(x.call ?? null, 'Call time') ?? null } : null; }),
      gear: rows<Gear>(b.gear, 200, (x) => { const item = text(x.item, 120); return item ? { item, who: text(x.who, 80), packed: x.packed === true } : null; }),
      shots: rows<Shot>(b.shots, 300, (x) => { const shot = text(x.shot, 200); return shot ? { shot, camera: text(x.camera, 60), lens: text(x.lens, 80),
        time: time(x.time ?? null, 'Shot time') ?? null, notes: text(x.notes, 400), done: x.done === true } : null; }),
    };
  }

  /** Same day, same person or same piece of gear on another shoot day: worth a warning. */
  private conflicts(d: ShootDay, sameDay: ShootDay[]) {
    const out: string[] = [];
    const people = (x: ShootDay) => (x.crew as Crew[]).map((c) => c.userId ?? c.name.toLowerCase());
    const gear = (x: ShootDay) => (x.gear as Gear[]).map((g) => g.item.toLowerCase());
    for (const o of sameDay) {
      if (o.id === d.id) continue;
      for (const c of d.crew as Crew[]) if (people(o).includes(c.userId ?? c.name.toLowerCase())) out.push(`${c.name} is also on “${o.title}”`);
      for (const g of d.gear as Gear[]) if (gear(o).includes(g.item.toLowerCase())) out.push(`${g.item} is also booked for “${o.title}”`);
    }
    return [...new Set(out)];
  }

  private json(d: ShootDay, sameDay: ShootDay[] = []) {
    return { id: d.id, projectId: d.projectId, date: d.date, title: d.title, callTime: d.callTime, wrapTime: d.wrapTime, location: d.location,
      address: d.address, notes: d.notes, crew: d.crew as Crew[], gear: d.gear as Gear[], shots: d.shots as Shot[], sentAt: d.sentAt?.toISOString() ?? null,
      createdBy: d.createdById, conflicts: this.conflicts(d, sameDay) };
  }

  /** Conflicts look across every project on that date, so the list loads the whole dates' days, then filters by visibility. */
  private async withConflicts(list: ShootDay[]) {
    const all = await this.db.shootDay.findMany({ where: { date: { in: [...new Set(list.map((d) => d.date))] } } });
    return list.map((d) => this.json(d, all.filter((o) => o.date === d.date)));
  }

  @Get()
  async list(@CurrentUser() user: User, @Query('from') from?: string, @Query('to') to?: string, @Query('projectId') projectId?: string) {
    const projects = await this.db.project.findMany({ where: { AND: [this.perms.projectWhere(user), projectId ? { id: projectId } : {}] }, select: { id: true } });
    const list = await this.db.shootDay.findMany({ where: { projectId: { in: projects.map((p) => p.id) },
      date: { gte: day(from) ?? '0000-01-01', lte: day(to) ?? '9999-12-31' } }, orderBy: [{ date: 'asc' }, { callTime: 'asc' }] });
    return this.withConflicts(list);
  }

  @Get(':id')
  async get(@CurrentUser() user: User, @Param('id') id: string) {
    const d = await this.db.shootDay.findUnique({ where: { id } });
    if (!d) throw fail(404, 'Shoot day not found');
    await this.project(user, d.projectId, false);
    return (await this.withConflicts([d]))[0];
  }

  @Post() @HttpCode(200)
  async create(@CurrentUser() user: User, @Body() b: DayDto) {
    const p = await this.project(user, b.projectId, true);
    const f = this.fields(b);
    if (!f.date) throw fail(400, 'Pick a date');
    if (!f.title) throw fail(400, 'Give the shoot day a title');
    const d = await this.db.shootDay.create({ data: { projectId: p.id, date: f.date, title: f.title, callTime: f.callTime ?? null, wrapTime: f.wrapTime ?? null,
      location: f.location ?? '', address: f.address ?? '', notes: f.notes ?? '', crew: f.crew ?? [], gear: f.gear ?? [], shots: f.shots ?? [], createdById: user.id } });
    this.events.emit(Events.shootDayChanged, { shootDayId: d.id, projectId: p.id, userId: user.id, change: 'planned' });
    return (await this.withConflicts([d]))[0];
  }

  @Patch(':id')
  async update(@CurrentUser() user: User, @Param('id') id: string, @Body() b: DayDto) {
    const d = await this.db.shootDay.findUnique({ where: { id } });
    if (!d) throw fail(404, 'Shoot day not found');
    await this.project(user, d.projectId, true);
    const f = this.fields(b);
    if (b.title !== undefined && !f.title) throw fail(400, 'Give the shoot day a title');
    const out = await this.db.shootDay.update({ where: { id }, data: f });
    return (await this.withConflicts([out]))[0];
  }

  /** Emails the call sheet to every crew member with an account (others get it from you). */
  @Post(':id/send') @HttpCode(200)
  async send(@CurrentUser() user: User, @Param('id') id: string) {
    const d = await this.db.shootDay.findUnique({ where: { id } });
    if (!d) throw fail(404, 'Shoot day not found');
    await this.project(user, d.projectId, true);
    const ids = (d.crew as Crew[]).map((c) => c.userId).filter((x): x is string => !!x);
    if (!ids.length) throw fail(400, 'Add crew members with a Hangar account to email them');
    const out = await this.db.shootDay.update({ where: { id }, data: { sentAt: new Date() } });
    this.events.emit(Events.shootDayChanged, { shootDayId: id, projectId: d.projectId, userId: user.id, change: 'sent', to: ids });
    return { ...(await this.withConflicts([out]))[0], sentTo: ids.length };
  }

  @Delete(':id') @HttpCode(204)
  async remove(@CurrentUser() user: User, @Param('id') id: string) {
    const d = await this.db.shootDay.findUnique({ where: { id } });
    if (!d) throw fail(404, 'Shoot day not found');
    await this.project(user, d.projectId, true);
    await this.db.shootDay.delete({ where: { id } });
  }
}

@Module({ controllers: [ScheduleController] })
export class ScheduleModule {}
