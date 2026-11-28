import { Body, Controller, Delete, Get, HttpCode, Module, Param, Patch, Post, Put } from '@nestjs/common';
import { Allow } from 'class-validator';
import { Can, CurrentUser } from '../auth/auth.guard';
import { changes, color, fail, trimmed } from '../common/util';
import { teamsJson } from '../library/serialize';
import { PermissionsService, TEAM_ROLES, type TeamRole, type User } from '../permissions/permissions.service';
import { DbService, accessChanged, nextSeq, tombstone } from '../prisma/db.service';

class TeamDto { @Allow() name?: unknown; @Allow() color?: unknown; }
class MemberDto { @Allow() role?: unknown; }

@Controller('api/teams')
export class TeamsController {
  constructor(private readonly db: DbService, private readonly perms: PermissionsService) {}

  private async row(id: string) {
    const t = await this.db.team.findUnique({ where: { id } });
    if (!t) throw fail(404, 'Team not found');
    return t;
  }
  private async out(id: string) { return (await teamsJson(this.db, [await this.row(id)]))[0]; }

  @Get()
  async list(@CurrentUser() user: User) {
    return teamsJson(this.db, await this.db.team.findMany({ where: this.perms.teamWhere(user), orderBy: { name: 'asc' } }));
  }

  @Post() @HttpCode(200) @Can('org.admin')
  async create(@Body() b: TeamDto) {
    const name = trimmed(b.name, 80);
    if (!name) throw fail(400, 'Team name required');
    const t = await this.db.tx(async (tx) => tx.team.create({ data: { name, color: color(b.color) ?? null, seq: await nextSeq(tx) } }));
    return this.out(t.id);
  }

  @Patch(':id')
  async update(@CurrentUser() user: User, @Param('id') id: string, @Body() b: TeamDto) {
    await this.perms.require(user, 'team.manage', { teamId: (await this.row(id)).id });
    const data = changes({ name: trimmed(b.name, 80) || undefined, color: color(b.color) });
    await this.db.tx(async (tx) => tx.team.update({ where: { id }, data: { ...data, seq: await nextSeq(tx) } }));
    return this.out(id);
  }

  @Delete(':id') @HttpCode(204) @Can('org.admin')
  async remove(@Param('id') id: string) {
    await this.row(id);
    if (await this.db.project.findFirst({ where: { teamId: id } })) throw fail(409, 'Move or delete this team’s projects first');
    await this.db.tx(async (tx) => {
      await tx.team.delete({ where: { id } });
      await tombstone(tx, 'team', id);
      await accessChanged(tx);
    });
  }

  @Put(':id/members/:userId')
  async setMember(@CurrentUser() user: User, @Param('id') id: string, @Param('userId') userId: string, @Body() b: MemberDto) {
    const team = await this.row(id);
    await this.perms.require(user, 'team.manage', { teamId: team.id });
    if (!await this.db.user.findUnique({ where: { id: userId } })) throw fail(404, 'User not found');
    // A built-in role, or a custom role's id (stored with its base role, which is what the apps show).
    const custom = typeof b.role === 'string' && !TEAM_ROLES.includes(b.role as TeamRole) ? await this.db.role.findUnique({ where: { id: b.role } }).catch(() => null) : null;
    if (b.role !== undefined && !custom && !TEAM_ROLES.includes(b.role as TeamRole)) throw fail(400, 'Unknown role');
    const role = custom ? custom.base : (b.role as TeamRole | undefined) ?? 'editor', roleId = custom?.id ?? null;
    await this.db.tx(async (tx) => {
      await tx.teamMember.upsert({ where: { teamId_userId: { teamId: team.id, userId } }, create: { teamId: team.id, userId, role, roleId }, update: { role, roleId } });
      await tx.team.update({ where: { id: team.id }, data: { seq: await nextSeq(tx) } });
      await accessChanged(tx);
    });
    return this.out(team.id);
  }

  @Delete(':id/members/:userId')
  async removeMember(@CurrentUser() user: User, @Param('id') id: string, @Param('userId') userId: string) {
    const team = await this.row(id);
    await this.perms.require(user, 'team.manage', { teamId: team.id });
    await this.db.tx(async (tx) => {
      await tx.teamMember.deleteMany({ where: { teamId: team.id, userId } });
      await tx.team.update({ where: { id: team.id }, data: { seq: await nextSeq(tx) } });
      await accessChanged(tx);
    });
    return this.out(team.id);
  }
}

@Module({ controllers: [TeamsController] })
export class TeamsModule {}
