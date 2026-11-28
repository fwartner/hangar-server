import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Allow } from 'class-validator';
import { randomBytes } from 'node:crypto';
import { CurrentUser } from '../auth/auth.guard';
import { EMAIL, hashPassword } from '../auth/passwords';
import { fail, str } from '../common/util';
import { Events } from '../events';
import type { Delivery, DeliveryNote, DeliveryVersion } from '../generated/prisma/client';
import { PermissionsService, type User } from '../permissions/permissions.service';
import { DbService } from '../prisma/db.service';
import { SettingsService } from '../settings/settings.service';

class DeliveryDto {
  @Allow() projectId?: unknown; @Allow() title?: unknown; @Allow() message?: unknown; @Allow() recipients?: unknown; @Allow() password?: unknown;
  @Allow() expiresDays?: unknown; @Allow() download?: unknown; @Allow() downloadAfterApproval?: unknown; @Allow() watermark?: unknown; @Allow() remindDays?: unknown; @Allow() assetIds?: unknown; @Allow() note?: unknown;
}
class NoteDto { @Allow() versionId?: unknown; @Allow() assetId?: unknown; @Allow() body?: unknown; @Allow() timecode?: unknown; }

type Full = Delivery & { versions: (DeliveryVersion & { notes: DeliveryNote[] })[] };

/** Team side of client deliveries: create, add versions, send, reply to client notes. */
@Controller('api/deliveries')
export class DeliveriesController {
  constructor(private readonly db: DbService, private readonly perms: PermissionsService, private readonly events: EventEmitter2,
    private readonly settings: SettingsService) {}

  private url = (d: Delivery) => `${this.settings.get('workspace.publicUrl')}/d/${d.token}`;

  json(d: Full) {
    return { id: d.id, projectId: d.projectId, title: d.title, message: d.message, url: this.url(d), hasPassword: !!d.pass, download: d.download, downloadAfterApproval: d.downloadAfterApproval, watermark: d.watermark,
      remindDays: d.remindDays, openedAt: d.openedAt?.toISOString() ?? null, remindedAt: d.remindedAt?.toISOString() ?? null,
      expiresAt: d.expiresAt?.toISOString() ?? null, recipients: d.recipients as string[], status: d.status, sentAt: d.sentAt?.toISOString() ?? null,
      createdAt: d.createdAt.toISOString(), createdBy: d.createdById,
      versions: [...d.versions].sort((a, b) => a.number - b.number).map((v) => ({ id: v.id, number: v.number, note: v.note, assetIds: v.assetIds as string[],
        decision: v.decision, decidedBy: v.decidedBy, decisionNote: v.decisionNote, decidedAt: v.decidedAt?.toISOString() ?? null, createdAt: v.createdAt.toISOString(),
        notes: [...v.notes].sort((a, b) => +a.createdAt - +b.createdAt).map((n) => ({ id: n.id, assetId: n.assetId, author: n.authorName, fromTeam: !!n.authorId,
          body: n.body, timecode: n.timecode, createdAt: n.createdAt.toISOString() })) })) };
  }

  private async full(id: string) {
    const d = await this.db.delivery.findUnique({ where: { id }, include: { versions: { include: { notes: true } } } });
    if (!d) throw fail(404, 'Delivery not found');
    return d;
  }

  /** Project, its team, and the user's right to work on it (editors and up). */
  private async project(user: User, projectId: unknown, action: 'view' | 'edit') {
    const p = typeof projectId === 'string' ? await this.db.project.findUnique({ where: { id: projectId } }) : null;
    if (!p) throw fail(404, 'Project not found');
    if (action === 'edit') await this.perms.require(user, 'team.edit', { teamId: p.teamId });
    else if (!(await this.db.project.count({ where: { AND: [{ id: p.id }, this.perms.projectWhere(user)] } }))) throw fail(404, 'Project not found');
    return p;
  }

  /** Clips must come from this project's shoots. */
  private async clips(projectId: string, v: unknown) {
    const ids = Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string'))].slice(0, 200) : [];
    if (!ids.length) throw fail(400, 'Pick at least one clip to deliver');
    const found = await this.db.asset.findMany({ where: { id: { in: ids }, shoot: { projectId } }, select: { id: true } });
    if (found.length !== ids.length) throw fail(400, 'Every clip must come from a shoot in this project');
    return ids;
  }

  private settingsOf(b: DeliveryDto) {
    const recipients = b.recipients === undefined ? undefined : (Array.isArray(b.recipients) ? b.recipients : String(b.recipients).split(/[,\s]+/))
      .map((x) => String(x).trim().toLowerCase()).filter(Boolean);
    if (recipients?.some((r) => !EMAIL.test(r))) throw fail(400, 'Check the email addresses');
    const days = b.expiresDays === undefined ? undefined : b.expiresDays === null || b.expiresDays === '' ? 0 : Number(b.expiresDays);
    if (days !== undefined && (!Number.isInteger(days) || days < 0 || days > 3650)) throw fail(400, 'Expiry must be 0 to 3650 days');
    const remind = b.remindDays === undefined ? undefined : b.remindDays === null || b.remindDays === '' || b.remindDays === 0 ? null : Number(b.remindDays);
    if (remind != null && (!Number.isInteger(remind) || remind < 1 || remind > 60)) throw fail(400, 'Reminders go out after 1 to 60 days');
    const min = this.settings.get('security.passwordMinLength');
    if (typeof b.password === 'string' && b.password && b.password.length < min) throw fail(400, `Passwords need at least ${min} characters`);
    return {
      title: str(b.title, 120)?.trim() || undefined, message: str(b.message, 4000), recipients,
      pass: b.password === undefined ? undefined : b.password ? hashPassword(String(b.password)) : null,
      expiresAt: days === undefined ? undefined : days ? new Date(Date.now() + days * 86_400_000) : null,
      download: typeof b.download === 'boolean' ? b.download : undefined,
      downloadAfterApproval: typeof b.downloadAfterApproval === 'boolean' ? b.downloadAfterApproval : undefined,
      watermark: typeof b.watermark === 'boolean' ? b.watermark : undefined, remindDays: remind,
    };
  }

  @Get()
  async list(@CurrentUser() user: User, @Query('projectId') projectId?: string) {
    const projects = await this.db.project.findMany({ where: { AND: [this.perms.projectWhere(user), projectId ? { id: projectId } : {}] }, select: { id: true } });
    const rows = await this.db.delivery.findMany({ where: { projectId: { in: projects.map((p) => p.id) } }, orderBy: { createdAt: 'desc' },
      include: { versions: { include: { notes: true } } } });
    return rows.map((d) => this.json(d));
  }

  @Get(':id')
  async get(@CurrentUser() user: User, @Param('id') id: string) {
    const d = await this.full(id);
    await this.project(user, d.projectId, 'view');
    return this.json(d);
  }

  @Post() @HttpCode(200)
  async create(@CurrentUser() user: User, @Body() b: DeliveryDto) {
    const p = await this.project(user, b.projectId, 'edit');
    const s = this.settingsOf(b);
    if (!s.title) throw fail(400, 'Give the delivery a title');
    const assetIds = await this.clips(p.id, b.assetIds);
    const defaultDays = this.settings.get('shares.expiryDays');
    const d = await this.db.delivery.create({ data: { projectId: p.id, title: s.title, message: s.message ?? '', recipients: s.recipients ?? [],
      pass: s.pass ?? null, download: s.download ?? this.settings.get('shares.allowDownloads'),
      downloadAfterApproval: s.downloadAfterApproval ?? false, watermark: s.watermark ?? false, remindDays: s.remindDays ?? null,
      expiresAt: s.expiresAt !== undefined ? s.expiresAt : defaultDays ? new Date(Date.now() + defaultDays * 86_400_000) : null,
      token: randomBytes(18).toString('base64url'), createdById: user.id,
      versions: { create: { number: 1, note: str(b.note, 2000) ?? '', assetIds } } }, include: { versions: { include: { notes: true } } } });
    if (this.settings.get('shares.requirePassword') && !d.pass) {
      await this.db.delivery.delete({ where: { id: d.id } });
      throw fail(400, 'Every client link needs a password on this server');
    }
    return this.json(d);
  }

  @Patch(':id')
  async update(@CurrentUser() user: User, @Param('id') id: string, @Body() b: DeliveryDto) {
    const d = await this.full(id);
    await this.project(user, d.projectId, 'edit');
    const s = this.settingsOf(b);
    if (s.pass === null && this.settings.get('shares.requirePassword')) throw fail(400, 'Every client link needs a password on this server');
    await this.db.delivery.update({ where: { id }, data: { ...s, recipients: s.recipients } });
    return this.json(await this.full(id));
  }

  @Post(':id/versions') @HttpCode(200)
  async version(@CurrentUser() user: User, @Param('id') id: string, @Body() b: DeliveryDto) {
    const d = await this.full(id);
    await this.project(user, d.projectId, 'edit');
    const assetIds = await this.clips(d.projectId, b.assetIds);
    const number = Math.max(0, ...d.versions.map((v) => v.number)) + 1;
    await this.db.delivery.update({ where: { id }, data: { status: d.sentAt ? 'sent' : 'draft',
      versions: { create: { number, note: str(b.note, 2000) ?? '', assetIds } } } });
    return this.json(await this.full(id));
  }

  /** Emails the link to the recipients (if email is set up) and marks the newest version as sent. */
  @Post(':id/send') @HttpCode(200)
  async send(@CurrentUser() user: User, @Param('id') id: string) {
    const d = await this.full(id);
    await this.project(user, d.projectId, 'edit');
    if (!(d.recipients as string[]).length) throw fail(400, 'Add at least one client email first');
    const out = await this.db.delivery.update({ where: { id }, data: { status: 'sent', sentAt: new Date() }, include: { versions: { include: { notes: true } } } });
    const latest = Math.max(...d.versions.map((v) => v.number));
    this.events.emit(Events.deliverySent, { deliveryId: id, projectId: d.projectId, userId: user.id, version: latest });
    return this.json(out);
  }

  /** Team reply on a clip of a version; clients see it on their page. */
  @Post(':id/notes') @HttpCode(200)
  async note(@CurrentUser() user: User, @Param('id') id: string, @Body() b: NoteDto) {
    const d = await this.full(id);
    await this.project(user, d.projectId, 'edit');
    const v = d.versions.find((x) => x.id === b.versionId);
    const body = str(b.body, 4000)?.trim();
    if (!v || typeof b.assetId !== 'string' || !(v.assetIds as string[]).includes(b.assetId)) throw fail(404, 'Clip not in this version');
    if (!body) throw fail(400, 'Write something first');
    await this.db.deliveryNote.create({ data: { versionId: v.id, assetId: b.assetId, authorName: user.name, authorId: user.id, body,
      timecode: b.timecode == null ? null : Math.max(0, Number(b.timecode) || 0) } });
    return this.json(await this.full(id));
  }

  @Delete(':id') @HttpCode(204)
  async remove(@CurrentUser() user: User, @Param('id') id: string) {
    const d = await this.full(id);
    await this.project(user, d.projectId, 'edit');
    await this.db.delivery.delete({ where: { id } });
  }
}
