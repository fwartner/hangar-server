import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { DbService } from '../prisma/db.service';
import { SettingsService } from '../settings/settings.service';
import { BUILTIN, type TeamRole, type User } from '../permissions/permissions.service';
import { fail, trimmed } from '../common/util';
import { CurrentUser, Public } from './auth.guard';
import { AuthService, userJson } from './auth.service';
import { checkPassword, hashPassword, sha } from './passwords';
import { hashBackup, newBackupCodes, newSecret, otpauth, verify } from './totp';
import { HttpException } from '@nestjs/common';
import { LoginDto, UpdateMeDto } from './dto';
import { AuditService } from '../audit/audit.module';
import { DIGEST_GROUPS, mergePrefs, PERSONAL_KINDS, prefsOf } from '../email/prefs';

@Controller('api')
export class AuthController {
  constructor(private readonly db: DbService, private readonly auth: AuthService, private readonly settings: SettingsService, private readonly audit: AuditService) {}

  @Public() @Post('login') @HttpCode(200)
  async login(@Body() b: LoginDto, @Req() req: Request) {
    const u = await this.db.user.findFirst({ where: { email: String(b.email ?? ''), active: true } });
    if (!u || !checkPassword(String(b.password ?? ''), u.pass)) {
      this.audit.write({ actorId: u?.id, actorName: String(b.email ?? '').slice(0, 120), action: 'Sign-in failed', ip: req.ip });
      throw fail(401, 'Wrong email or password');
    }
    if (u.accessUntil && u.accessUntil < new Date()) throw fail(403, `Your access ended on ${u.accessUntil.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}. Ask your admin to extend it`);
    if (u.totp) {
      const c = String((b as { code?: unknown }).code ?? '').trim();
      if (!c) throw new HttpException({ message: 'Enter the 6-digit code from your authenticator app', errors: { code: 'required' } }, 401);
      const backups = u.backupCodes as string[], h = hashBackup(c);
      if (backups.includes(h)) await this.db.user.update({ where: { id: u.id }, data: { backupCodes: backups.filter((x) => x !== h) } });
      else if (!verify(this.settings.unseal(u.totp), c)) throw new HttpException({ message: 'That code didn\'t work. Try the newest one from your app', errors: { code: 'wrong' } }, 401);
    }
    this.audit.write({ actorId: u.id, actorName: u.name || u.email, action: 'Signed in', target: String(b.device ?? '').slice(0, 80) || null, ip: req.ip });
    return { token: await this.auth.issueToken(u.id, b.device), user: userJson(u) };
  }

  @Get('me')
  async me(@CurrentUser() user: User) {
    const [teams, devices] = await Promise.all([
      this.db.teamMember.findMany({ where: { userId: user.id }, include: { team: true, customRole: true }, orderBy: { team: { name: 'asc' } } }),
      this.db.token.findMany({ where: { userId: user.id, kind: 'device' }, orderBy: { lastSeen: 'desc' } }),
    ]);
    return { user, teams: teams.map((m) => ({ id: m.team.id, name: m.team.name, role: m.role, roleId: m.roleId, roleName: m.customRole?.name ?? null,
        perms: m.customRole ? m.customRole.perms : BUILTIN[m.role as TeamRole] ?? [] })),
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

  /** Two-factor: state, then setup (a pending secret), enable with a first code (returns backup codes once), disable with the password. */
  @Get('me/2fa')
  async twoFactor(@CurrentUser() user: User) {
    const u = await this.db.user.findUnique({ where: { id: user.id }, select: { totp: true, backupCodes: true } });
    return { enabled: !!u?.totp, backupCodesLeft: (u?.backupCodes as string[] | undefined)?.length ?? 0 };
  }

  @Post('me/2fa/setup') @HttpCode(200)
  async twoFactorSetup(@CurrentUser() user: User) {
    const secret = newSecret();
    await this.db.user.update({ where: { id: user.id }, data: { totpPending: this.settings.seal(secret) } });
    return { secret, url: otpauth(secret, user.email, this.settings.get('workspace.name') || 'Hangar') };
  }

  @Post('me/2fa/enable') @HttpCode(200)
  async twoFactorEnable(@CurrentUser() user: User, @Body() b: Record<string, unknown>) {
    const u = await this.db.user.findUnique({ where: { id: user.id } });
    if (!u?.totpPending) throw fail(400, 'Start the setup first');
    if (!verify(this.settings.unseal(u.totpPending), String(b?.code ?? ''))) throw fail(400, 'That code didn\'t work. Check the time on your phone and try the newest code');
    const codes = newBackupCodes();
    await this.db.user.update({ where: { id: user.id }, data: { totp: u.totpPending, totpPending: null, backupCodes: codes.map(hashBackup) } });
    return { enabled: true, backupCodes: codes };
  }

  @Post('me/2fa/disable') @HttpCode(200)
  async twoFactorDisable(@CurrentUser() user: User, @Body() b: Record<string, unknown>) {
    const u = await this.db.user.findUnique({ where: { id: user.id } });
    if (!u || !checkPassword(String(b?.currentPassword ?? ''), u.pass)) throw fail(403, 'Current password is wrong');
    await this.db.user.update({ where: { id: user.id }, data: { totp: null, totpPending: null, backupCodes: [] } });
    return { enabled: false };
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

  /** Tokens for AI assistants: listed apart from devices, shown once when made, revoked with DELETE /api/devices/:id. */
  @Get('me/tokens')
  async tokens(@CurrentUser() user: User) {
    const ts = await this.db.token.findMany({ where: { userId: user.id, kind: 'mcp' }, orderBy: { createdAt: 'desc' } });
    return ts.map((t) => ({ id: t.id, name: t.device, createdAt: t.createdAt.toISOString(), lastUsedAt: +t.lastSeen === +t.createdAt ? null : t.lastSeen.toISOString() }));
  }

  @Post('me/tokens') @HttpCode(200)
  async newToken(@CurrentUser() user: User, @Body() b: { name?: unknown }) {
    const name = String(b?.name ?? '').trim();
    if (!name) throw fail(400, 'Give the token a name, for example the app that uses it');
    const token = await this.auth.issueToken(user.id, name, 'mcp');
    const t = await this.db.token.findUniqueOrThrow({ where: { hash: sha(token) } });
    return { id: t.id, name: t.device, token };
  }

  @Delete('devices/:id') @HttpCode(204)
  async removeDevice(@CurrentUser() user: User, @Param('id') id: string) {
    await this.db.token.deleteMany({ where: { id, userId: user.id } });
  }
}
