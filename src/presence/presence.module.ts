import { Body, Controller, Delete, Get, HttpCode, Module, Post, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { CurrentUser } from '../auth/auth.guard';
import { fail } from '../common/util';
import { PermissionsService, type User } from '../permissions/permissions.service';
import { DbService } from '../prisma/db.service';

type Seen = { name: string; shootId: string; clipId: string | null; t: number; playing: boolean; at: number };
/** Who is looking at which shoot right now. ponytail: in memory, one server process; heartbeats every few seconds, gone after 15 s. */
const seen = new Map<string, Seen>();

/** Live review: one person leads a shoot's player, the others follow over SSE. ponytail: in memory too; a lead goes stale 20 s after its last beat. */
type Live = { leaderId: string; leaderName: string; clipId: string | null; t: number; playing: boolean; at: number };
const live = new Map<string, Live>();
const followers = new Map<string, Set<Response>>();
const fresh = (id: string) => { const l = live.get(id); if (l && Date.now() - l.at > 20_000) live.delete(id); return live.get(id) ?? null; };
const view = (l: Live | null) => l && { leaderId: l.leaderId, leaderName: l.leaderName, clipId: l.clipId, t: l.t, playing: l.playing, ago: Date.now() - l.at };
const push = (id: string) => { const msg = `data: ${JSON.stringify(view(fresh(id)))}\n\n`; for (const r of followers.get(id) ?? []) r.write(msg); };

@Controller('api/presence')
export class PresenceController {
  constructor(private readonly db: DbService, private readonly perms: PermissionsService) {}

  private async canSee(user: User, shootId: unknown) {
    const shoot = typeof shootId === 'string' ? await this.db.shoot.findUnique({ where: { id: shootId } }) : null;
    if (!shoot) throw fail(404, 'Shoot not found');
    await this.perms.require(user, 'shoot.view', { shoot });
    return shoot.id;
  }

  /** Heartbeat from a shoot page: where I am and whether I'm playing. */
  @Post() @HttpCode(204)
  async beat(@CurrentUser() user: User, @Body() b: { shootId?: unknown; clipId?: unknown; t?: unknown; playing?: unknown }) {
    const shootId = await this.canSee(user, b?.shootId);
    seen.set(user.id, { name: user.name || user.email, shootId, clipId: typeof b.clipId === 'string' ? b.clipId : null,
      t: Number(b.t) || 0, playing: b.playing === true, at: Date.now() });
  }

  /** Everyone else on this shoot in the last 15 seconds. */
  @Get()
  async list(@CurrentUser() user: User, @Query('shootId') shootId?: string) {
    const id = await this.canSee(user, shootId), now = Date.now();
    for (const [k, v] of seen) if (now - v.at > 15_000) seen.delete(k);
    return [...seen].filter(([k, v]) => k !== user.id && v.shootId === id).map(([userId, v]) => ({ userId, name: v.name, clipId: v.clipId, t: v.t, playing: v.playing }));
  }

  @Get('live')
  async liveState(@CurrentUser() user: User, @Query('shootId') shootId?: string) {
    const id = await this.canSee(user, shootId);
    return { live: view(fresh(id)), followers: followers.get(id)?.size ?? 0 };
  }

  /** Start leading, or as the leader send where the player is. Someone else leading: 409. */
  @Post('live') @HttpCode(200)
  async lead(@CurrentUser() user: User, @Body() b: { shootId?: unknown; clipId?: unknown; t?: unknown; playing?: unknown }) {
    const id = await this.canSee(user, b?.shootId), cur = fresh(id);
    if (cur && cur.leaderId !== user.id) throw fail(409, `${cur.leaderName} is leading a live session`);
    live.set(id, { leaderId: user.id, leaderName: user.name || user.email, clipId: typeof b.clipId === 'string' ? b.clipId : null,
      t: Math.max(0, Number(b.t) || 0), playing: b.playing === true, at: Date.now() });
    push(id);
    return { followers: followers.get(id)?.size ?? 0 };
  }

  @Delete('live') @HttpCode(204)
  async end(@CurrentUser() user: User, @Query('shootId') shootId?: string) {
    const id = await this.canSee(user, shootId);
    if (fresh(id)?.leaderId === user.id) { live.delete(id); push(id); }
  }

  /** Followers: the leader's player as server-sent events; `null` when the session ends. */
  @Get('live/stream')
  async stream(@CurrentUser() user: User, @Query('shootId') shootId: string | undefined, @Req() req: Request, @Res() res: Response) {
    const id = await this.canSee(user, shootId);
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
    res.write(`data: ${JSON.stringify(view(fresh(id)))}\n\n`);
    const set = followers.get(id) ?? new Set<Response>(); set.add(res); followers.set(id, set);
    let had = !!fresh(id);
    const ping = setInterval(() => { const now = !!fresh(id); if (had && !now) res.write('data: null\n\n'); else res.write(': ping\n\n'); had = now; }, 5000);
    req.on('close', () => { clearInterval(ping); set.delete(res); if (!set.size) followers.delete(id); });
  }
}

@Module({ controllers: [PresenceController] })
export class PresenceModule {}
