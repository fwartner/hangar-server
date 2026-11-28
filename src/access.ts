import { type Db, nextSeq, currentSeq, shootJson, assetJson, rollsFor } from './db.ts';
import { HttpError } from './http.ts';

export type Role = 'admin' | 'member';
export type TeamRole = 'manager' | 'editor' | 'viewer';
export type User = { id: string; name: string; email: string; role: Role; mustChangePassword: boolean };
type Row = Record<string, any>;

export const TEAM_ROLES: TeamRole[] = ['manager', 'editor', 'viewer'];
const rank = { viewer: 0, editor: 1, manager: 2 } as const;
export const isAdmin = (u: User) => u.role === 'admin';

export function teamRole(db: Db, u: User, teamId: string | null | undefined): TeamRole | null {
  if (!teamId) return null;
  const r = db.prepare('SELECT role FROM team_members WHERE team_id = ? AND user_id = ?').get(teamId, u.id) as Row | undefined;
  return (r?.role as TeamRole) ?? null;
}

/** Admins pass always; others need at least `min` in the team. */
export function requireTeam(db: Db, u: User, teamId: string | null | undefined, min: TeamRole) {
  if (isAdmin(u)) return;
  const r = teamRole(db, u, teamId);
  if (!r || rank[r] < rank[min]) throw new HttpError(403, min === 'manager' ? 'Only team managers can do this' : 'You cannot change this team’s work');
}

export const requireAdmin = (u: User) => { if (!isAdmin(u)) throw new HttpError(403, 'Only admins can do this'); };

/**
 * Shoots a user may see: admins everything; members the shoots of their teams' projects,
 * plus Inbox shoots (no project yet) they uploaded.
 */
export function shootScope(u: User, alias = 's') {
  if (isAdmin(u)) return { sql: '1 = 1', params: [] as string[] };
  return {
    sql: `(${alias}.project_id IN (SELECT p.id FROM projects p JOIN team_members m ON m.team_id = p.team_id WHERE m.user_id = ?)
      OR (${alias}.project_id IS NULL AND ${alias}.created_by = ?))`,
    params: [u.id, u.id],
  };
}

export function shootRow(db: Db, id: string): Row {
  const r = db.prepare('SELECT * FROM shoots WHERE id = ?').get(id) as Row | undefined;
  if (!r) throw new HttpError(404, 'Shoot not found');
  return r;
}

const projectTeam = (db: Db, projectId: string | null) =>
  projectId ? (db.prepare('SELECT team_id FROM projects WHERE id = ?').get(projectId) as Row | undefined)?.team_id ?? null : null;

export function canSeeShoot(db: Db, u: User, s: Row) {
  if (isAdmin(u)) return true;
  if (!s.project_id) return s.created_by === u.id;
  return teamRole(db, u, projectTeam(db, s.project_id)) !== null;
}

export function requireSeeShoot(db: Db, u: User, s: Row) {
  if (!canSeeShoot(db, u, s)) throw new HttpError(404, 'Shoot not found'); // 404, not 403: don't reveal it exists
}

export function requireEditShoot(db: Db, u: User, s: Row) {
  requireSeeShoot(db, u, s);
  if (isAdmin(u) || (!s.project_id && s.created_by === u.id)) return;
  requireTeam(db, u, projectTeam(db, s.project_id), 'editor');
}

/** Who can see a shoot changed: clients with an older cursor get a full copy instead of a delta. */
export function accessChanged(db: Db) {
  const seq = nextSeq(db);
  db.prepare(`INSERT INTO meta(k, v) VALUES('access_seq', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v`).run(String(seq));
}

export function tombstone(db: Db, entity: string, id: string) {
  db.prepare('INSERT INTO tombstones(seq, entity, id) VALUES(?, ?, ?)').run(nextSeq(db), entity, id);
}

export const teamJson = (db: Db, t: Row) => ({
  id: t.id, name: t.name, color: t.color ?? null, seq: t.seq,
  members: db.prepare(`SELECT u.id AS userId, u.name, u.email, m.role FROM team_members m JOIN users u ON u.id = m.user_id
    WHERE m.team_id = ? ORDER BY u.name`).all(t.id),
});
export const clientJson = (c: Row) => ({ id: c.id, name: c.name, contact: c.contact, email: c.email, phone: c.phone,
  notes: c.notes, teamId: c.team_id ?? null, seq: c.seq });
export const projectJson = (db: Db, p: Row) => {
  const agg = db.prepare(`SELECT COUNT(DISTINCT s.id) AS shoots, COUNT(a.id) AS clips, COALESCE(SUM(a.size), 0) AS size
    FROM shoots s LEFT JOIN assets a ON a.shoot_id = s.id WHERE s.project_id = ?`).get(p.id) as Row;
  return { id: p.id, name: p.name, clientId: p.client_id ?? null, teamId: p.team_id, status: p.status, startsOn: p.starts_on ?? null,
    dueOn: p.due_on ?? null, description: p.description, color: p.color ?? null, tags: JSON.parse(p.tags),
    shootCount: agg.shoots, clipCount: agg.clips, size: agg.size, seq: p.seq };
};

/** SQL condition "column is one of my teams" with its bound parameters. */
const inMyTeams = (u: User, column: string): [string, string[]] =>
  isAdmin(u) ? ['1 = 1', []] : [`${column} IN (SELECT team_id FROM team_members WHERE user_id = ?)`, [u.id]];

/** Everything this user may see that changed after `since`. `full: true` means: replace the local copy. */
export function sync(db: Db, u: User, since: number) {
  const accessSeq = Number((db.prepare(`SELECT v FROM meta WHERE k = 'access_seq'`).get() as Row | undefined)?.v ?? 0);
  const full = since > 0 && since < accessSeq;
  if (full) since = 0;
  const seq = currentSeq(db);
  const scope = shootScope(u);
  const [tSql, tP] = inMyTeams(u, 'id'), [pSql, pP] = inMyTeams(u, 'team_id');
  const teams = (db.prepare(`SELECT * FROM teams WHERE ${tSql} AND seq > ? ORDER BY name`).all(...tP, since) as Row[]).map((t) => teamJson(db, t));
  const projects = (db.prepare(`SELECT * FROM projects WHERE ${pSql} AND seq > ? ORDER BY name`).all(...pP, since) as Row[])
    .map((p) => projectJson(db, p));
  const clients = (db.prepare(`SELECT * FROM clients WHERE (${pSql} OR id IN (SELECT client_id FROM projects WHERE ${pSql})) AND seq > ? ORDER BY name`)
    .all(...pP, ...pP, since) as Row[]).map(clientJson);
  const shoots = (db.prepare(`SELECT * FROM shoots s WHERE ${scope.sql} AND s.seq > ? ORDER BY s.seq`).all(...scope.params, since) as Row[])
    .map((r) => shootJson(db, r));
  const rolls = new Map<string, ReturnType<typeof rollsFor>>();
  const assets = (db.prepare(`SELECT a.* FROM assets a JOIN shoots s ON s.id = a.shoot_id WHERE ${scope.sql} AND a.seq > ? ORDER BY a.seq`)
    .all(...scope.params, since) as Row[]).map((r) => {
    if (!rolls.has(r.shoot_id)) rolls.set(r.shoot_id, rollsFor(db, r.shoot_id));
    return assetJson(r, rolls.get(r.shoot_id)!);
  });
  const deleted = full ? [] : db.prepare('SELECT entity, id FROM tombstones WHERE seq > ? ORDER BY seq').all(since);
  return { seq, full, teams, projects, clients, shoots, assets, deleted };
}
