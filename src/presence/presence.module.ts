import { Body, Controller, Get, HttpCode, Module, Post, Query } from '@nestjs/common';
import { CurrentUser } from '../auth/auth.guard';
import { fail } from '../common/util';
import { PermissionsService, type User } from '../permissions/permissions.service';
import { DbService } from '../prisma/db.service';

type Seen = { name: string; shootId: string; clipId: string | null; t: number; playing: boolean; at: number };
/** Who is looking at which shoot right now. ponytail: in memory, one server process; heartbeats every few seconds, gone after 15 s. */
const seen = new Map<string, Seen>();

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
}

@Module({ controllers: [PresenceController] })
export class PresenceModule {}
