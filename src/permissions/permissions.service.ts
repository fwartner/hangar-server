import { Global, Injectable, Module } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client';
import { DbService } from '../prisma/db.service';
import { fail } from '../common/util';

export type Role = 'admin' | 'member';
export type TeamRole = 'manager' | 'editor' | 'viewer';
export type User = { id: string; name: string; email: string; role: Role; mustChangePassword: boolean; tokenId: string };
export const TEAM_ROLES: TeamRole[] = ['manager', 'editor', 'viewer'];
const rank = { viewer: 0, editor: 1, manager: 2 } as const;

type ShootRef = { projectId: string | null; createdById: string | null };
export type Action =
  | 'org.admin' // manage users, teams, shared clients
  | 'settings.manage' // server settings and the setup wizard
  | 'team.manage' | 'team.edit' // { teamId }
  | 'client.manage' // { teamId } (null = shared client)
  | 'shoot.view' | 'shoot.edit' | 'shoot.delete' // { shoot }
  | 'share.delete' // { shoot, share }
  | 'trash.access' // { trash }
  | 'trash.purge';
export type Resource = {
  teamId?: string | null; shoot?: ShootRef; share?: { createdById: string }; trash?: { deletedById: string | null };
};

/**
 * Every authorization decision lives here: `can()` answers, `require()` throws the matching error,
 * the `*Where` helpers are the visibility rules as Prisma filters.
 */
@Injectable()
export class PermissionsService {
  constructor(private readonly db: DbService) {}

  isAdmin = (u: User) => u.role === 'admin';

  async teamRole(u: User, teamId: string | null | undefined): Promise<TeamRole | null> {
    if (!teamId) return null;
    const m = await this.db.teamMember.findUnique({ where: { teamId_userId: { teamId, userId: u.id } } });
    return (m?.role as TeamRole) ?? null;
  }

  private async atLeast(u: User, teamId: string | null | undefined, min: TeamRole) {
    if (this.isAdmin(u)) return true;
    const r = await this.teamRole(u, teamId);
    return !!r && rank[r] >= rank[min];
  }

  private async projectTeam(projectId: string | null) {
    return projectId ? (await this.db.project.findUnique({ where: { id: projectId }, select: { teamId: true } }))?.teamId ?? null : null;
  }

  async can(u: User, action: Action, r: Resource = {}): Promise<boolean> {
    const admin = this.isAdmin(u);
    switch (action) {
      case 'org.admin': case 'settings.manage': case 'trash.purge': return admin;
      case 'team.manage': return this.atLeast(u, r.teamId, 'manager');
      case 'team.edit': return this.atLeast(u, r.teamId, 'editor');
      case 'client.manage': return r.teamId ? this.atLeast(u, r.teamId, 'manager') : admin;
      case 'trash.access': return admin || r.trash?.deletedById === u.id;
      case 'shoot.view': {
        const s = r.shoot!;
        if (admin) return true;
        if (!s.projectId) return s.createdById === u.id; // Inbox: own uploads only
        return (await this.teamRole(u, await this.projectTeam(s.projectId))) !== null;
      }
      case 'shoot.edit': case 'shoot.delete': {
        const s = r.shoot!;
        if (!(await this.can(u, 'shoot.view', r))) return false;
        if (admin || (!s.projectId && s.createdById === u.id)) return true;
        return this.atLeast(u, await this.projectTeam(s.projectId), action === 'shoot.edit' ? 'editor' : 'manager');
      }
      case 'share.delete': return r.share!.createdById === u.id || admin || this.can(u, 'shoot.edit', r);
    }
  }

  /** Like can(), but throws the error the API reports for it. */
  async require(u: User, action: Action, r: Resource = {}) {
    if (await this.can(u, action, r)) return;
    switch (action) {
      case 'org.admin': case 'settings.manage': throw fail(403, 'Only admins can do this');
      case 'trash.purge': throw fail(403, 'Only admins can empty the Trash');
      case 'trash.access': throw fail(404, 'Not in the Trash');
      case 'team.manage': throw fail(403, 'Only team managers can do this');
      case 'team.edit': throw fail(403, 'You cannot change this team’s work');
      case 'client.manage': throw fail(403, r.teamId ? 'Only team managers can do this' : 'Only admins can do this');
      case 'shoot.view': throw fail(404, 'Shoot not found'); // 404, not 403: don't reveal it exists
      case 'shoot.edit': case 'shoot.delete': case 'share.delete':
        await this.require(u, 'shoot.view', r);
        throw fail(403, action === 'shoot.delete' ? 'Only admins and team managers can delete footage' : 'You cannot change this team’s work');
    }
  }

  private mine(u: User): Prisma.TeamWhereInput { return { members: { some: { userId: u.id } } }; }

  /** Shoots a user may see: admins everything; members their teams' projects, plus Inbox shoots they uploaded. */
  shootWhere(u: User): Prisma.ShootWhereInput {
    return this.isAdmin(u) ? {} : { OR: [{ project: { team: this.mine(u) } }, { projectId: null, createdById: u.id }] };
  }
  teamWhere(u: User): Prisma.TeamWhereInput { return this.isAdmin(u) ? {} : this.mine(u); }
  projectWhere(u: User): Prisma.ProjectWhereInput { return this.isAdmin(u) ? {} : { team: this.mine(u) }; }
  clientWhere(u: User): Prisma.ClientWhereInput {
    return this.isAdmin(u) ? {} : { OR: [{ team: this.mine(u) }, { projects: { some: { team: this.mine(u) } } }] };
  }
}

@Global()
@Module({ providers: [PermissionsService], exports: [PermissionsService] })
export class PermissionsModule {}
