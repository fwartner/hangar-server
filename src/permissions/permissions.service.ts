import { Global, Injectable, Module } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client';
import { DbService } from '../prisma/db.service';
import { fail } from '../common/util';

export type Role = 'admin' | 'member';
export type TeamRole = 'manager' | 'editor' | 'viewer';
export type User = { id: string; name: string; email: string; role: Role; mustChangePassword: boolean; tokenId: string };
export const TEAM_ROLES: TeamRole[] = ['manager', 'editor', 'viewer'];

/** What a role inside a team may do. Built-in roles have fixed sets; custom roles (table `roles`) pick their own. */
export const PERMS = {
  'footage.edit': { group: 'Footage', label: 'Rate, tag, add notes and markers', hint: 'Also file shoots into projects' },
  'footage.delete': { group: 'Footage', label: 'Delete footage', hint: 'Goes to the Trash' },
  'resolve.export': { group: 'Footage', label: 'Send to DaVinci Resolve', hint: 'Manifest, originals and FCPXML' },
  'shares.create': { group: 'Deliveries and review', label: 'Create share links', hint: '' },
  'work.edit': { group: 'Projects and clients', label: 'Tasks, schedule and deliveries', hint: 'Create and change them' },
  'projects.manage': { group: 'Projects and clients', label: 'Create and edit projects', hint: '' },
  'clients.manage': { group: 'Projects and clients', label: 'Manage clients and contacts', hint: '' },
  'members.manage': { group: 'People', label: 'Manage the team', hint: 'Name, members and their roles' },
} as const;
export type Perm = keyof typeof PERMS;
export const ALL_PERMS = Object.keys(PERMS) as Perm[];
export const BUILTIN: Record<TeamRole, Perm[]> = {
  viewer: ['resolve.export'],
  editor: ['footage.edit', 'resolve.export', 'shares.create', 'work.edit'],
  manager: ALL_PERMS,
};
const SHOOT_PERM = { 'shoot.edit': 'footage.edit', 'shoot.delete': 'footage.delete', 'share.create': 'shares.create', 'shoot.export': 'resolve.export' } as const;

type ShootRef = { projectId: string | null; createdById: string | null };
export type Action =
  | 'org.admin' // manage users, teams, shared clients
  | 'settings.manage' // server settings and the setup wizard
  | 'team.manage' | 'team.edit' | 'project.manage' // { teamId }
  | 'client.manage' // { teamId } (null = shared client)
  | 'shoot.view' | 'shoot.edit' | 'shoot.delete' | 'share.create' | 'shoot.export' // { shoot }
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

  /** The person's permissions in a team: their custom role's, else their built-in role's; null when not a member. */
  async teamPerms(userId: string, teamId: string | null | undefined): Promise<Perm[] | null> {
    if (!teamId) return null;
    const m = await this.db.teamMember.findUnique({ where: { teamId_userId: { teamId, userId } }, include: { customRole: true } });
    if (!m) return null;
    return m.customRole ? (m.customRole.perms as Perm[]) : BUILTIN[m.role as TeamRole] ?? [];
  }

  private async has(u: User, teamId: string | null | undefined, p: Perm) {
    return this.isAdmin(u) || !!(await this.teamPerms(u.id, teamId))?.includes(p);
  }

  private async projectTeam(projectId: string | null) {
    return projectId ? (await this.db.project.findUnique({ where: { id: projectId }, select: { teamId: true } }))?.teamId ?? null : null;
  }

  async can(u: User, action: Action, r: Resource = {}): Promise<boolean> {
    const admin = this.isAdmin(u);
    switch (action) {
      case 'org.admin': case 'settings.manage': case 'trash.purge': return admin;
      case 'team.manage': return this.has(u, r.teamId, 'members.manage');
      case 'team.edit': return this.has(u, r.teamId, 'work.edit');
      case 'project.manage': return this.has(u, r.teamId, 'projects.manage');
      case 'client.manage': return r.teamId ? this.has(u, r.teamId, 'clients.manage') : admin;
      case 'trash.access': return admin || r.trash?.deletedById === u.id;
      case 'shoot.view': {
        const s = r.shoot!;
        if (admin) return true;
        if (!s.projectId) return s.createdById === u.id; // Inbox: own uploads only
        return (await this.teamRole(u, await this.projectTeam(s.projectId))) !== null;
      }
      case 'shoot.edit': case 'shoot.delete': case 'share.create': case 'shoot.export': {
        const s = r.shoot!;
        if (!(await this.can(u, 'shoot.view', r))) return false;
        if (admin || (!s.projectId && s.createdById === u.id)) return true;
        return this.has(u, await this.projectTeam(s.projectId), SHOOT_PERM[action]);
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
      case 'team.manage': case 'project.manage': throw fail(403, 'Your role in this team does not allow this');
      case 'team.edit': throw fail(403, 'You cannot change this team’s work');
      case 'client.manage': throw fail(403, r.teamId ? 'Your role in this team does not allow this' : 'Only admins can do this');
      case 'shoot.view': throw fail(404, 'Shoot not found'); // 404, not 403: don't reveal it exists
      case 'shoot.edit': case 'shoot.delete': case 'share.delete': case 'share.create': case 'shoot.export':
        await this.require(u, 'shoot.view', r);
        throw fail(403, action === 'shoot.delete' ? 'Your role does not allow deleting footage' : action === 'share.create' ? 'Your role does not allow share links'
          : action === 'shoot.export' ? 'Your role does not allow sending footage to Resolve' : 'You cannot change this team’s work');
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
