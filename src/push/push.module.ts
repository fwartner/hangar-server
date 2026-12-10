import { createHash, createHmac } from 'node:crypto';
import { Controller, Get, Injectable, Module } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { CurrentUser } from '../auth/auth.guard';
import { fail } from '../common/util';
import { config } from '../config';
import { Events } from '../events';
import { PermissionsService, type User } from '../permissions/permissions.service';
import { DbService } from '../prisma/db.service';
import { secretKey } from '../settings/secrets';
import { SettingsService } from '../settings/settings.service';

/** Pushee's REST API; env only (a different region or a test double). */
const API = process.env.PUSHEE_API_URL ?? 'https://pushee.io/api/v1';
/** Clips arriving in one shoot within this window become one push. */
const BATCH_MS = 2 * 60_000;

/**
 * Who a user is for Pushee: unique across every Hangar server sharing one Pushee project. The install id is derived
 * from the server key, so it stays the same across restarts and never reveals the key.
 */
export function pushIdentity(installKey: Buffer, userId: string, identitySecret: string) {
  const install = createHash('sha256').update(installKey).update('pushee-install').digest('hex').slice(0, 12);
  const externalId = `hangar:${install}:${userId}`;
  return { externalId, identityHash: identitySecret ? createHmac('sha256', identitySecret).update(externalId).digest('hex') : null };
}

/** Phone pushes through Pushee for the moments worth interrupting someone: new footage, a task, a mention. */
@Injectable()
export class PushService {
  private readonly installKey = secretKey(config.data);
  // ponytail: in-memory batching, a restart inside the window drops that push; a queue if that ever matters
  private readonly pending = new Map<string, { count: number; actorId: string | null; timer: NodeJS.Timeout }>();

  constructor(private readonly settings: SettingsService, private readonly db: DbService, private readonly perms: PermissionsService) {}
  onModuleDestroy() { for (const p of this.pending.values()) clearTimeout(p.timer); }

  enabled() { return !!this.settings.get('integrations.pusheeRestKey'); }
  identity(userId: string) { return pushIdentity(this.installKey, userId, this.settings.get('integrations.pusheeIdentitySecret')); }

  /** Fire and forget: a failed push is logged (never the key) and never fails the request that caused it. */
  send(userIds: string[], title: string, body: string, key: string, data: Record<string, string> = {}) {
    const ids = [...new Set(userIds)].slice(0, 1000);
    if (!this.enabled() || !ids.length) return;
    fetch(`${API}/notifications`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.settings.get('integrations.pusheeRestKey')}`, 'Content-Type': 'application/json',
        Accept: 'application/json', 'Idempotency-Key': key },
      body: JSON.stringify({ title, body, external_ids: ids.map((id) => this.identity(id).externalId), data }),
    }).then((r) => { if (!r.ok) console.warn(`push not sent: HTTP ${r.status}`); })
      .catch((e) => console.warn('push not sent:', e?.message ?? e));
  }

  /** A card dump is hundreds of events: one push per shoot once the clips stop arriving. */
  @OnEvent(Events.uploadImported)
  imported(e: { shootId: string; userId: string | null }) {
    if (!this.enabled()) return;
    const p = this.pending.get(e.shootId);
    if (p) { p.count++; p.timer.refresh(); return; }
    const entry = { count: 1, actorId: e.userId, timer: setTimeout(() => {
      this.pending.delete(e.shootId);
      this.newFootage(e.shootId, entry.count, entry.actorId).catch((err) => console.warn('push not sent:', err?.message ?? err));
    }, BATCH_MS) };
    entry.timer.unref();
    this.pending.set(e.shootId, entry);
  }

  private async newFootage(shootId: string, count: number, actorId: string | null) {
    const shoot = await this.db.shoot.findUnique({ where: { id: shootId } });
    if (!shoot) return;
    // ponytail: one query per active user; fine for studio-sized teams, a single join when teams get large
    const users = await this.db.user.findMany({ where: { active: true, id: actorId ? { not: actorId } : undefined } });
    const can = await Promise.all(users.map((u) => this.db.shoot.count({ where: { AND: [{ id: shootId },
      this.perms.shootWhere({ id: u.id, name: u.name, email: u.email, role: u.role, mustChangePassword: false, tokenId: '' } as User)] } })));
    const who = actorId ? (await this.db.user.findUnique({ where: { id: actorId }, select: { name: true } }))?.name : null;
    const clips = count === 1 ? 'a clip' : `${count} clips`;
    this.send(users.filter((_, i) => can[i] > 0).map((u) => u.id), shoot.name,
      who ? `${who} uploaded ${clips}` : `${clips[0].toUpperCase()}${clips.slice(1)} arrived from the ingest folder`,
      `footage-${shootId}-${Date.now()}`, { shoot_id: shootId });
  }

  @OnEvent(Events.taskChanged)
  async task(e: { taskId: string; userId: string; assigneeId?: string | null; change: string }) {
    if (!this.enabled() || !e.assigneeId || e.assigneeId === e.userId || e.change === 'done') return;
    const [t, who] = await Promise.all([this.db.task.findUnique({ where: { id: e.taskId } }), this.db.user.findUnique({ where: { id: e.userId }, select: { name: true } })]).catch(() => [null, null] as const);
    if (!t) return;
    this.send([e.assigneeId], `${who?.name ?? 'Someone'} gave you a task`, t.title, `task-${e.taskId}-${e.assigneeId}`, t.shootId ? { shoot_id: t.shootId } : {});
  }

  @OnEvent(Events.commentCreated)
  async mention(e: { commentId: string; assetId: string; shootId: string; userId: string; mentions: string[] }) {
    const to = e.mentions.filter((id) => id !== e.userId);
    if (!this.enabled() || !to.length) return;
    const [c, who] = await Promise.all([this.db.comment.findUnique({ where: { id: e.commentId } }), this.db.user.findUnique({ where: { id: e.userId }, select: { name: true } })]).catch(() => [null, null] as const);
    if (!c) return;
    this.send(to, `${who?.name ?? 'Someone'} mentioned you`, c.body.slice(0, 180), `mention-${e.commentId}`, { shoot_id: e.shootId });
  }
}

@Controller('api/me/push')
export class PushController {
  constructor(private readonly push: PushService) {}

  /** The app's Pushee login. 404 while push is off, so the app never asks for notification permission. */
  @Get()
  me(@CurrentUser() user: User) {
    if (!this.push.enabled()) throw fail(404, 'Push notifications are not set up on this server');
    return this.push.identity(user.id);
  }
}

@Module({ controllers: [PushController], providers: [PushService] })
export class PushModule {}
