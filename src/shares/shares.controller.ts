import { Body, Controller, Delete, Get, HttpCode, Param, Post } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Allow } from 'class-validator';
import { randomBytes } from 'node:crypto';
import type { Share } from '../generated/prisma/client';
import { CurrentUser } from '../auth/auth.guard';
import { hashPassword } from '../auth/passwords';
import { fail, iso } from '../common/util';
import { Events } from '../events';
import { PermissionsService, type User } from '../permissions/permissions.service';
import { DbService } from '../prisma/db.service';
import { SettingsService } from '../settings/settings.service';

class ShareDto {
  @Allow() shootId?: unknown; @Allow() expiresDays?: unknown; @Allow() download?: unknown; @Allow() minRating?: unknown; @Allow() password?: unknown;
}

@Controller('api/shares')
export class SharesController {
  constructor(private readonly db: DbService, private readonly perms: PermissionsService, private readonly events: EventEmitter2,
    private readonly settings: SettingsService) {}

  private json = (s: Share) => ({ token: s.token, url: `${this.settings.get('workspace.publicUrl')}/s/${s.token}`, shootId: s.shootId,
    minRating: s.minRating, expiresAt: iso(s.expiresAt), hasPassword: !!s.pass, download: s.download, created: s.createdAt.toISOString() });

  private async shoot(id: string) {
    const s = await this.db.shoot.findUnique({ where: { id } });
    if (!s) throw fail(404, 'Shoot not found');
    return s;
  }

  @Post() @HttpCode(200)
  async create(@CurrentUser() user: User, @Body() b: ShareDto) {
    const shoot = await this.shoot(String(b.shootId));
    await this.perms.require(user, 'share.create', { shoot });
    const set = this.settings;
    const days = b.expiresDays === undefined ? set.get('shares.expiryDays') : Number(b.expiresDays);
    const password = typeof b.password === 'string' && b.password ? b.password : null;
    if (!password && set.get('shares.requirePassword')) throw fail(400, 'Share links need a password on this server');
    if (password) set.checkPassword(password);
    const download = !set.get('shares.allowDownloads') ? 'none' : ['none', 'proxy', 'original'].includes(b.download as string) ? b.download as string : 'proxy';
    const share = await this.db.share.create({ data: {
      token: randomBytes(9).toString('base64url'), shootId: shoot.id, minRating: Math.min(5, Math.max(0, Number(b.minRating) || 0)),
      expiresAt: Number.isFinite(days) && days > 0 ? new Date(Date.now() + days * 864e5) : null,
      pass: password ? hashPassword(password) : null, download, createdById: user.id } });
    this.events.emit(Events.shareCreated, { token: share.token, shootId: shoot.id, userId: user.id });
    return this.json(share);
  }

  @Get()
  async list(@CurrentUser() user: User) {
    return (await this.db.share.findMany({ where: { shoot: this.perms.shootWhere(user) }, orderBy: { createdAt: 'desc' } })).map(this.json);
  }

  @Delete(':token') @HttpCode(204)
  async remove(@CurrentUser() user: User, @Param('token') token: string) {
    const share = await this.db.share.findUnique({ where: { token } });
    if (!share) throw fail(404, 'Share not found');
    await this.perms.require(user, 'share.delete', { share, shoot: await this.shoot(share.shootId) });
    await this.db.share.delete({ where: { token } });
  }
}
