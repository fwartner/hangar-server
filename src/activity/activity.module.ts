import { Controller, Get, HttpCode, Injectable, Module, Post, Query } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { CurrentUser } from '../auth/auth.guard';
import { Events } from '../events';
import type { Activity, Prisma } from '../generated/prisma/client';
import { PermissionsService, type User } from '../permissions/permissions.service';
import { DbService } from '../prisma/db.service';

type Rec = { kind: string; actorId?: string | null; shootId?: string | null; assetId?: string | null; projectId?: string | null; data?: Record<string, unknown> };

/** Turns domain events into activity rows. Failures are logged, never thrown into the request that caused them. */
@Injectable()
export class ActivityRecorder {
  constructor(private readonly db: DbService) {}

  private save(r: Rec) {
    this.db.activity.create({ data: { kind: r.kind, actorId: r.actorId ?? null, shootId: r.shootId ?? null, assetId: r.assetId ?? null,
      projectId: r.projectId ?? null, data: (r.data ?? {}) as Prisma.InputJsonValue } }).catch((e) => console.warn('activity not saved:', e?.message ?? e));
  }

  /** One row per uploader and shoot per half hour, counting clips, so a card dump is one line, not 300. */
  @OnEvent(Events.uploadImported)
  async imported(e: { assetId: string; shootId: string; userId: string | null }) {
    try {
      const recent = await this.db.activity.findFirst({ where: { kind: 'upload.imported', shootId: e.shootId, actorId: e.userId ?? null,
        createdAt: { gte: new Date(Date.now() - 30 * 60_000) } }, orderBy: { createdAt: 'desc' } });
      if (recent) {
        const n = Number((recent.data as { count?: number }).count ?? 1) + 1;
        await this.db.activity.update({ where: { id: recent.id }, data: { data: { count: n }, createdAt: new Date() } });
      } else this.save({ kind: 'upload.imported', actorId: e.userId, shootId: e.shootId, assetId: e.assetId, data: { count: 1 } });
    } catch (err: any) { console.warn('activity not saved:', err?.message ?? err); }
  }

  @OnEvent(Events.shootMoved)
  moved(e: { shootId: string; fromProjectId: string | null; toProjectId: string | null; userId: string }) {
    this.save({ kind: 'shoot.moved', actorId: e.userId, shootId: e.shootId, projectId: e.toProjectId, data: { from: e.fromProjectId } });
  }

  @OnEvent(Events.shareCreated)
  shared(e: { shootId: string; userId: string }) { this.save({ kind: 'share.created', actorId: e.userId, shootId: e.shootId }); }

  @OnEvent(Events.itemDeleted)
  async deleted(e: { trashId: string; shootId: string; userId: string }) {
    const t = await this.db.trash.findUnique({ where: { id: e.trashId } }).catch(() => null);
    this.save({ kind: 'trash.deleted', actorId: e.userId, shootId: e.shootId, data: { label: t?.label ?? '' } });
  }

  @OnEvent(Events.itemRestored)
  async restored(e: { trashId: string; shootId: string; userId: string }) {
    const sh = await this.db.shoot.findUnique({ where: { id: e.shootId } }).catch(() => null);
    this.save({ kind: 'trash.restored', actorId: e.userId, shootId: e.shootId, data: { label: sh?.name ?? '' } });
  }

  @OnEvent(Events.userInvited)
  async invited(e: { userId: string; email: string; invitedBy: string }) {
    const u = await this.db.user.findUnique({ where: { id: e.userId } }).catch(() => null);
    this.save({ kind: 'user.invited', actorId: e.invitedBy, data: { name: u?.name || e.email } });
  }

  @OnEvent(Events.commentCreated)
  async commented(e: { commentId: string; assetId: string; shootId: string; userId: string }) {
    const c = await this.db.comment.findUnique({ where: { id: e.commentId } }).catch(() => null);
    this.save({ kind: 'comment.created', actorId: e.userId, shootId: e.shootId, assetId: e.assetId,
      data: { excerpt: (c?.body ?? '').slice(0, 140), timecode: c?.timecode ?? null } });
  }

  @OnEvent(Events.commentResolved)
  resolved(e: { assetId: string; shootId: string; userId: string }) {
    this.save({ kind: 'comment.resolved', actorId: e.userId, shootId: e.shootId, assetId: e.assetId });
  }

  @OnEvent(Events.projectCreated)
  created(e: { projectId: string; userId: string }) { this.save({ kind: 'project.created', actorId: e.userId, projectId: e.projectId }); }

  @OnEvent(Events.shootDayChanged)
  async shootDay(e: { shootDayId: string; projectId: string; userId: string; change: string }) {
    const d = await this.db.shootDay.findUnique({ where: { id: e.shootDayId } }).catch(() => null);
    this.save({ kind: 'shootday.' + e.change, actorId: e.userId, projectId: e.projectId, data: { shootDayId: e.shootDayId, title: d?.title ?? '', date: d?.date ?? '' } });
  }

  @OnEvent(Events.taskChanged)
  async taskChanged(e: { taskId: string; projectId: string; userId: string; change: string; assigneeId?: string | null }) {
    const t = await this.db.task.findUnique({ where: { id: e.taskId } }).catch(() => null);
    const a = e.assigneeId ? await this.db.user.findUnique({ where: { id: e.assigneeId }, select: { name: true } }).catch(() => null) : null;
    this.save({ kind: 'task.' + e.change, actorId: e.userId, projectId: e.projectId, shootId: t?.shootId, assetId: t?.assetId,
      data: { title: t?.title ?? '', assignee: a?.name ?? null } });
  }

  @OnEvent(Events.deliverySent)
  async deliverySent(e: { deliveryId: string; projectId: string; userId: string; version: number }) {
    const d = await this.db.delivery.findUnique({ where: { id: e.deliveryId } }).catch(() => null);
    this.save({ kind: 'delivery.sent', actorId: e.userId, projectId: e.projectId, data: { deliveryId: e.deliveryId, title: d?.title ?? '', version: e.version } });
  }

  @OnEvent(Events.deliveryNote)
  async deliveryNote(e: { deliveryId: string; projectId: string; assetId: string; name: string }) {
    const d = await this.db.delivery.findUnique({ where: { id: e.deliveryId } }).catch(() => null);
    this.save({ kind: 'delivery.note', projectId: e.projectId, assetId: e.assetId, data: { deliveryId: e.deliveryId, title: d?.title ?? '', name: e.name } });
  }

  @OnEvent(Events.deliveryDecision)
  async deliveryDecision(e: { deliveryId: string; projectId: string; decision: string; name: string }) {
    const d = await this.db.delivery.findUnique({ where: { id: e.deliveryId } }).catch(() => null);
    this.save({ kind: 'delivery.decision', projectId: e.projectId, data: { deliveryId: e.deliveryId, title: d?.title ?? '', name: e.name, decision: e.decision } });
  }

  @OnEvent(Events.projectStatus)
  status(e: { projectId: string; to: string; userId: string }) { this.save({ kind: 'project.status', actorId: e.userId, projectId: e.projectId, data: { to: e.to } }); }
}

const plural = (n: number, one: string, many: string) => (n === 1 ? one : `${n} ${many}`);

@Controller('api/activity')
export class ActivityController {
  constructor(private readonly db: DbService, private readonly perms: PermissionsService) {}

  /** Items about shoots and projects the user can see; items about neither (invitations) are for admins only. */
  private async where(user: User, projectId?: string): Promise<Prisma.ActivityWhereInput> {
    const scope: Prisma.ActivityWhereInput = projectId ? { projectId } : {};
    if (this.perms.isAdmin(user)) return scope;
    const [shoots, projects] = await Promise.all([
      this.db.shoot.findMany({ where: this.perms.shootWhere(user), select: { id: true } }),
      this.db.project.findMany({ where: this.perms.projectWhere(user), select: { id: true } }),
    ]);
    return { AND: [scope, { OR: [{ shootId: { in: shoots.map((s) => s.id) } }, { shootId: null, projectId: { in: projects.map((p) => p.id) } }] }] };
  }

  private async json(items: Activity[]) {
    const ids = (k: keyof Activity) => [...new Set(items.map((i) => i[k] as string | null).filter((x): x is string => !!x))];
    const [users, shoots, assets, projects] = await Promise.all([
      this.db.user.findMany({ where: { id: { in: ids('actorId') } }, select: { id: true, name: true } }),
      this.db.shoot.findMany({ where: { id: { in: ids('shootId') } }, select: { id: true, name: true } }),
      this.db.asset.findMany({ where: { id: { in: ids('assetId') } }, select: { id: true, fileName: true } }),
      this.db.project.findMany({ where: { id: { in: ids('projectId') } }, select: { id: true, name: true } }),
    ]);
    const name = <T extends { id: string }>(list: T[], key: keyof T) => new Map(list.map((x) => [x.id, String(x[key])]));
    const U = name(users, 'name'), S = name(shoots, 'name'), A = name(assets, 'fileName'), P = name(projects, 'name');
    return items.map((i) => {
      const d = i.data as Record<string, any>, who = (i.actorId && U.get(i.actorId)) || 'Someone';
      const shoot = (i.shootId && S.get(i.shootId)) || 'a shoot', clip = (i.assetId && A.get(i.assetId)) || 'a clip';
      const project = (i.projectId && P.get(i.projectId)) || 'a project';
      const text = {
        'upload.imported': i.actorId ? `${who} uploaded ${plural(Number(d.count ?? 1), 'a clip', 'clips')} to ${shoot}`
          : `${plural(Number(d.count ?? 1), 'A clip', 'clips')} arrived in ${shoot} from the ingest folder`,
        'shoot.moved': i.projectId ? `${who} moved ${shoot} to ${project}` : `${who} moved ${shoot} back to the Inbox`,
        'share.created': `${who} shared ${shoot}`,
        'trash.deleted': `${who} moved ${d.label || shoot} to the Trash`,
        'trash.restored': `${who} restored ${d.label || shoot}`,
        'user.invited': `${who} invited ${d.name ?? 'someone'}`,
        'comment.created': `${who} commented on ${clip}: “${d.excerpt ?? ''}”`,
        'comment.resolved': `${who} resolved a comment on ${clip}`,
        'project.created': `${who} created ${project}`,
        'shootday.planned': `${who} planned ${d.title} on ${d.date ? new Date(d.date + 'T12:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : 'a day'}`,
        'shootday.sent': `${who} sent the call sheet for ${d.title}`,
        'task.created': d.assignee ? `${who} added “${d.title}” for ${d.assignee}` : `${who} added the task “${d.title}”`,
        'task.assigned': `${who} gave “${d.title}” to ${d.assignee ?? 'someone'}`,
        'task.done': `${who} finished “${d.title}”`,
        'delivery.sent': `${who} sent ${d.title} (version ${d.version}) to the client`,
        'delivery.note': `${d.name} left a note on ${d.title}`,
        'delivery.decision': d.decision === 'approved' ? `${d.name} approved ${d.title}` : `${d.name} asked for changes on ${d.title}`,
        'project.status': `${who} set ${project} to ${String(d.to ?? '').replace(/^\w/, (c) => c.toUpperCase())}`,
      }[i.kind] ?? `${who} did something`;
      const link = i.kind === 'user.invited' ? '#/people' : i.kind === 'trash.deleted' ? '#/trash' : i.kind.startsWith('delivery.') ? `#/deliveries/${d.deliveryId}` : i.kind.startsWith('task.') ? `#/board?project=${i.projectId}` : i.kind.startsWith('shootday.') ? `#/schedule/${d.shootDayId}`
        : i.shootId ? `#/shoots/${i.shootId}${i.assetId ? `?clip=${i.assetId}${d.timecode != null ? `&t=${d.timecode}` : ''}` : ''}`
        : i.projectId ? `#/projects/${i.projectId}` : '#/';
      return { id: i.id, kind: i.kind, actor: i.actorId ? { id: i.actorId, name: who } : null, text, link, createdAt: i.createdAt.toISOString(),
        shootId: i.shootId, assetId: i.assetId, projectId: i.projectId };
    });
  }

  @Get()
  async list(@CurrentUser() user: User, @Query('before') before?: string, @Query('limit') limit?: string, @Query('projectId') projectId?: string) {
    const n = Math.min(Math.max(Number(limit) || 50, 1), 200);
    const at = before && !Number.isNaN(Date.parse(before)) ? new Date(before) : undefined;
    const rows = await this.db.activity.findMany({ where: { AND: [await this.where(user, projectId), at ? { createdAt: { lt: at } } : {}] },
      orderBy: { createdAt: 'desc' }, take: n + 1 });
    const page = rows.slice(0, n);
    const u = await this.db.user.findUnique({ where: { id: user.id }, select: { activitySeenAt: true } });
    return { items: await this.json(page), next: rows.length > n ? page[page.length - 1].createdAt.toISOString() : null, seenAt: u?.activitySeenAt?.toISOString() ?? null };
  }

  @Get('unread')
  async unread(@CurrentUser() user: User) {
    const u = await this.db.user.findUnique({ where: { id: user.id }, select: { activitySeenAt: true } });
    const count = await this.db.activity.count({ where: { AND: [await this.where(user),
      { NOT: { actorId: user.id } }, u?.activitySeenAt ? { createdAt: { gt: u.activitySeenAt } } : {}] } });
    return { count };
  }

  @Post('seen') @HttpCode(204)
  async seen(@CurrentUser() user: User) {
    await this.db.user.update({ where: { id: user.id }, data: { activitySeenAt: new Date() } });
  }
}

@Module({ providers: [ActivityRecorder], controllers: [ActivityController] })
export class ActivityModule {}
