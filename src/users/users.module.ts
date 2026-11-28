import { Body, Controller, Delete, Get, HttpCode, Module, Param, Patch, Post } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type { User as UserRow } from '../generated/prisma/client';
import { Can, CurrentUser } from '../auth/auth.guard';
import { userJson } from '../auth/auth.service';
import { CreateUserDto, UpdateUserDto } from '../auth/dto';
import { hashPassword } from '../auth/passwords';
import { day, fail, trimmed } from '../common/util';
import { Events } from '../events';
import { PermissionsService, type User } from '../permissions/permissions.service';
import { DbService, accessChanged } from '../prisma/db.service';
import { SettingsService } from '../settings/settings.service';

@Controller('api/users')
export class UsersController {
  constructor(private readonly db: DbService, private readonly perms: PermissionsService, private readonly events: EventEmitter2,
    private readonly settings: SettingsService) {}

  private async row(id: string) {
    const u = await this.db.user.findUnique({ where: { id } });
    if (!u) throw fail(404, 'User not found');
    return u;
  }
  private async out(u: UserRow) {
    const [teams, passkeys, seen] = await Promise.all([this.db.teamMember.findMany({ where: { userId: u.id }, include: { team: true } }),
      this.db.passkey.count({ where: { userId: u.id } }), this.db.token.findFirst({ where: { userId: u.id }, orderBy: { lastSeen: 'desc' }, select: { lastSeen: true } })]);
    return { ...userJson(u), active: u.active, created: u.createdAt.toISOString(), accessUntil: u.accessUntil?.toISOString().slice(0, 10) ?? null,
      security: { twoFactor: !!u.totp, passkeys }, lastSeen: seen?.lastSeen.toISOString() ?? null,
      teams: teams.map((m) => ({ id: m.team.id, name: m.team.name, role: m.role })) };
  }
  private activeAdmins = () => this.db.user.count({ where: { role: 'admin', active: true } });
  private async emailFree(email: string, except = '') {
    if (await this.db.user.findFirst({ where: { email, id: { not: except } } })) throw fail(409, 'Email already in use');
  }

  /** Admins manage everyone; members see the people they share a team with. */
  @Get()
  async list(@CurrentUser() user: User) {
    if (this.perms.isAdmin(user)) return Promise.all((await this.db.user.findMany({ orderBy: { name: 'asc' } })).map((u) => this.out(u)));
    return this.db.user.findMany({ where: { active: true, teams: { some: { team: { members: { some: { userId: user.id } } } } } },
      select: { id: true, name: true, email: true }, orderBy: { name: 'asc' } });
  }

  @Post() @HttpCode(200) @Can('org.admin')
  async create(@CurrentUser() me: User, @Body() b: CreateUserDto) {
    this.settings.checkPassword(b.password);
    await this.emailFree(b.email);
    const role = b.role === undefined ? this.settings.get('team.defaultRole') : b.role === 'admin' ? 'admin' : 'member';
    const u = await this.db.user.create({ data: { name: trimmed(b.name, 80) || b.email.split('@')[0], email: b.email,
      pass: hashPassword(b.password), role, mustChange: b.mustChangePassword !== false } });
    this.events.emit(Events.userInvited, { userId: u.id, email: u.email, invitedBy: me.id });
    return this.out(u);
  }

  @Patch(':id') @Can('org.admin')
  async update(@CurrentUser() me: User, @Param('id') id: string, @Body() b: UpdateUserDto) {
    const u = await this.row(id);
    if (b.password !== undefined) this.settings.checkPassword(b.password);
    const role = b.role === undefined ? undefined : b.role === 'admin' ? 'admin' : 'member';
    const active = typeof b.active === 'boolean' ? b.active : undefined;
    const accessUntil = b.accessUntil === undefined ? undefined : b.accessUntil === null || b.accessUntil === '' ? null : day(b.accessUntil) ? new Date(day(b.accessUntil) + 'T23:59:59') : 'bad';
    if (accessUntil === 'bad') throw fail(400, 'Access end must look like 2026-12-31');
    const losesAdmin = u.role === 'admin' && u.active && (role === 'member' || active === false);
    if (losesAdmin && await this.activeAdmins() <= 1) throw fail(409, 'Keep at least one active admin');
    if (b.email !== undefined) await this.emailFree(b.email, u.id);
    const updated = await this.db.tx(async (tx) => {
      const r = await tx.user.update({ where: { id: u.id }, data: { name: trimmed(b.name, 80) || undefined, email: b.email, role, active, accessUntil,
        ...(b.password ? { pass: hashPassword(b.password), mustChange: u.id !== me.id ? true : undefined } : {}) } });
      if (active === false || b.password) await tx.token.deleteMany({ where: { userId: u.id } });
      if (role !== undefined || active !== undefined) await accessChanged(tx);
      return r;
    });
    return this.out(updated);
  }

  @Delete(':id') @HttpCode(204) @Can('org.admin')
  async remove(@CurrentUser() me: User, @Param('id') id: string) {
    const u = await this.row(id);
    if (u.id === me.id) throw fail(409, 'You cannot delete your own account');
    if (u.role === 'admin' && u.active && await this.activeAdmins() <= 1) throw fail(409, 'Keep at least one active admin');
    await this.db.tx(async (tx) => { await tx.user.delete({ where: { id: u.id } }); await accessChanged(tx); });
  }
}

@Module({ controllers: [UsersController] })
export class UsersModule {}
