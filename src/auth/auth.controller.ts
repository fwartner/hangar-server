import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post } from '@nestjs/common';
import { DbService } from '../prisma/db.service';
import { SettingsService } from '../settings/settings.service';
import type { User } from '../permissions/permissions.service';
import { fail, trimmed } from '../common/util';
import { CurrentUser, Public } from './auth.guard';
import { AuthService, userJson } from './auth.service';
import { checkPassword, hashPassword } from './passwords';
import { LoginDto, UpdateMeDto } from './dto';
import { DIGEST_GROUPS, mergePrefs, PERSONAL_KINDS, prefsOf } from '../email/prefs';

@Controller('api')
export class AuthController {
  constructor(private readonly db: DbService, private readonly auth: AuthService, private readonly settings: SettingsService) {}

  @Public() @Post('login') @HttpCode(200)
  async login(@Body() b: LoginDto) {
    const u = await this.db.user.findFirst({ where: { email: String(b.email ?? ''), active: true } });
    if (!u || !checkPassword(String(b.password ?? ''), u.pass)) throw fail(401, 'Wrong email or password');
    return { token: await this.auth.issueToken(u.id, b.device), user: userJson(u) };
  }

  @Get('me')
  async me(@CurrentUser() user: User) {
    const [teams, devices] = await Promise.all([
      this.db.teamMember.findMany({ where: { userId: user.id }, include: { team: true }, orderBy: { team: { name: 'asc' } } }),
      this.db.token.findMany({ where: { userId: user.id }, orderBy: { lastSeen: 'desc' } }),
    ]);
    return { user, teams: teams.map((m) => ({ id: m.team.id, name: m.team.name, role: m.role })),
      devices: devices.map((d) => ({ id: d.id, name: d.device, lastSeen: d.lastSeen.toISOString(), current: d.id === user.tokenId })) };
  }

  @Patch('me')
  async updateMe(@CurrentUser() user: User, @Body() b: UpdateMeDto) {
    const me = await this.db.user.findUnique({ where: { id: user.id } });
    if (!me) throw fail(404, 'User not found');
    if (b.password !== undefined) this.settings.checkPassword(b.password);
    if ((b.email !== undefined || b.password !== undefined) && !checkPassword(String(b.currentPassword ?? ''), me.pass)) throw fail(403, 'Current password is wrong');
    if (b.email !== undefined && await this.db.user.findFirst({ where: { email: b.email, id: { not: user.id } } })) throw fail(409, 'Email already in use');
    const updated = await this.db.$transaction(async (tx) => {
      const u = await tx.user.update({ where: { id: user.id }, data: { name: trimmed(b.name, 80) || undefined, email: b.email,
        ...(b.password ? { pass: hashPassword(b.password), mustChange: false } : {}) } });
      if (b.password) await tx.token.deleteMany({ where: { userId: user.id, id: { not: user.tokenId } } }); // sign out other devices
      return u;
    });
    return userJson(updated);
  }

  /** Your own notification settings; kinds the admin turned off for everyone are marked as such. */
  @Get('me/notifications')
  async notifications(@CurrentUser() user: User) {
    const u = await this.db.user.findUnique({ where: { id: user.id }, select: { prefs: true } });
    return this.prefsJson(prefsOf(u?.prefs));
  }

  @Patch('me/notifications')
  async setNotifications(@CurrentUser() user: User, @Body() b: Record<string, unknown>) {
    const u = await this.db.user.findUnique({ where: { id: user.id }, select: { prefs: true } });
    const p = mergePrefs(u?.prefs, b ?? {});
    await this.db.user.update({ where: { id: user.id }, data: { prefs: p } });
    return this.prefsJson(p);
  }

  private prefsJson(p: ReturnType<typeof prefsOf>) {
    const on = this.settings.get('email.notifications') as string[];
    return { kinds: Object.entries(PERSONAL_KINDS).map(([id, label]) => ({ id, label, allowed: id === 'delivery.decision' || on.includes(id) })),
      groups: Object.entries(DIGEST_GROUPS).map(([id, g]) => ({ id, label: g.label })),
      email: p.email, digest: p.digest, digestAt: p.digestAt, quietFrom: p.quietFrom, quietTo: p.quietTo };
  }

  @Delete('devices/:id') @HttpCode(204)
  async removeDevice(@CurrentUser() user: User, @Param('id') id: string) {
    await this.db.token.deleteMany({ where: { id, userId: user.id } });
  }
}
