import { Body, Controller, Delete, Get, HttpCode, Module, Param, Patch, Post } from '@nestjs/common';
import { Allow } from 'class-validator';
import { Can } from '../auth/auth.guard';
import { fail, trimmed } from '../common/util';
import { ALL_PERMS, BUILTIN, PERMS, type Perm, TEAM_ROLES, type TeamRole } from '../permissions/permissions.service';
import { DbService, accessChanged } from '../prisma/db.service';

class RoleDto { @Allow() name?: unknown; @Allow() base?: unknown; @Allow() perms?: unknown; }

const BUILTIN_NAMES: Record<TeamRole, string> = { manager: 'Manager', editor: 'Editor', viewer: 'Viewer' };

/** Custom team roles. Admins make them; team managers hand them out like the built-in ones. */
@Controller('api/roles')
export class RolesController {
  constructor(private readonly db: DbService) {}

  @Get()
  async list() {
    const [roles, counts] = await Promise.all([
      this.db.role.findMany({ orderBy: { name: 'asc' } }),
      this.db.teamMember.groupBy({ by: ['role', 'roleId'], _count: { _all: true } }),
    ]);
    const people = (role: string, roleId: string | null) => counts.filter((c) => (roleId ? c.roleId === roleId : !c.roleId && c.role === role)).reduce((n, c) => n + c._count._all, 0);
    return {
      perms: ALL_PERMS.map((id) => ({ id, ...PERMS[id] })),
      roles: [
        ...TEAM_ROLES.map((id) => ({ id, name: BUILTIN_NAMES[id], builtIn: true, base: id, perms: BUILTIN[id], people: people(id, null) })),
        ...roles.map((r) => ({ id: r.id, name: r.name, builtIn: false, base: r.base, perms: r.perms as Perm[], people: people('', r.id) })),
      ],
    };
  }

  private fields(b: RoleDto, partial: boolean) {
    const name = trimmed(b.name, 60);
    if (!partial && !name) throw fail(400, 'Give the role a name');
    if (name && (TEAM_ROLES as string[]).includes(name.toLowerCase())) throw fail(400, 'That name belongs to a built-in role');
    if (b.base !== undefined && !(TEAM_ROLES as unknown[]).includes(b.base)) throw fail(400, 'Base role must be manager, editor or viewer');
    let perms: Perm[] | undefined;
    if (b.perms !== undefined) {
      if (!Array.isArray(b.perms) || b.perms.some((p) => !(ALL_PERMS as unknown[]).includes(p))) throw fail(400, 'Unknown permission');
      perms = ALL_PERMS.filter((p) => (b.perms as unknown[]).includes(p));
    }
    const base = b.base as TeamRole | undefined;
    return { ...(name ? { name } : {}), ...(base ? { base } : {}), ...(perms ? { perms } : !partial ? { perms: BUILTIN[base ?? 'editor'] } : {}) };
  }

  private async unique<T>(fn: () => Promise<T>) {
    try { return await fn(); } catch (e: any) { if (e?.code === 'P2002') throw fail(409, 'A role with this name exists'); throw e; }
  }

  @Post() @HttpCode(200) @Can('org.admin')
  async create(@Body() b: RoleDto) {
    const r = await this.unique(() => this.db.role.create({ data: this.fields(b, false) as any }));
    return { id: r.id };
  }

  @Patch(':id') @Can('org.admin')
  async update(@Param('id') id: string, @Body() b: RoleDto) {
    if (!(await this.db.role.findUnique({ where: { id } }))) throw fail(404, 'Role not found');
    const data = this.fields(b, true);
    await this.db.tx(async (tx) => {
      await tx.role.update({ where: { id }, data });
      if (data.base) await tx.teamMember.updateMany({ where: { roleId: id }, data: { role: data.base } });
      await accessChanged(tx);
    });
    return { id };
  }

  /** People with the role fall back to its base role. */
  @Delete(':id') @HttpCode(204) @Can('org.admin')
  async remove(@Param('id') id: string) {
    await this.db.tx(async (tx) => { await tx.role.deleteMany({ where: { id } }); await accessChanged(tx); });
  }
}

@Module({ controllers: [RolesController] })
export class RolesModule {}
