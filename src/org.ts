import { type Db, newId, now, nextSeq } from './db.ts';
import { body, HttpError, type Req, type Router } from './http.ts';
import { requireUser, hashPassword, checkPassword, issueToken, validEmail, validPassword, userJson } from './auth.ts';
import { type User, TEAM_ROLES, isAdmin, requireAdmin, requireTeam, accessChanged, tombstone, teamJson, clientJson, projectJson } from './access.ts';

type Row = Record<string, any>;
export const STATUSES = ['planning', 'shooting', 'editing', 'review', 'delivered', 'archived'] as const;

const str = (v: unknown, max = 500) => (typeof v === 'string' ? v.trim().slice(0, max) : undefined);
const color = (v: unknown) => (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v) ? v : v === null ? null : undefined);
const day = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : v === null ? null : undefined);
const tagList = (v: unknown) => Array.isArray(v) ? [...new Set(v.filter((t) => typeof t === 'string' && t.trim()).map((t) => t.trim().slice(0, 40)))].slice(0, 50) : undefined;
const noContent = (res: any) => res.writeHead(204).end();

/** Build "SET a = ?, b = ?" from the fields that were actually sent. */
function patch(db: Db, table: string, id: string, fields: Record<string, unknown>) {
  const set = Object.entries(fields).filter(([, v]) => v !== undefined);
  if (!set.length) throw new HttpError(400, 'Nothing to change');
  db.prepare(`UPDATE ${table} SET ${set.map(([k]) => `${k} = ?`).join(', ')}, seq = ? WHERE id = ?`)
    .run(...set.map(([, v]) => (Array.isArray(v) ? JSON.stringify(v) : (v as any))), nextSeq(db), id);
}

export function orgRoutes(r: Router, db: Db) {
  const auth = (req: Req) => requireUser(db, req, req.query);
  const row = (table: string, id: string, what: string) => {
    const x = db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id) as Row | undefined;
    if (!x) throw new HttpError(404, `${what} not found`);
    return x;
  };
  const activeAdmins = () => (db.prepare(`SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND active = 1`).get() as Row).n as number;
  const myTeams = (u: User) => db.prepare(`SELECT t.id, t.name, m.role FROM team_members m JOIN teams t ON t.id = m.team_id WHERE m.user_id = ? ORDER BY t.name`).all(u.id);

  // --- sign in and own account
  r.post('/api/login', async (req) => {
    const b = await body(req);
    const u = db.prepare('SELECT * FROM users WHERE email = ? AND active = 1').get(String(b.email ?? '')) as Row | undefined;
    if (!u || !checkPassword(String(b.password ?? ''), u.pass)) throw new HttpError(401, 'Wrong email or password');
    return { token: issueToken(db, u.id, b.device), user: userJson(u) };
  });
  r.post('/api/setup', () => { throw new HttpError(410, 'The admin account is created automatically on first start'); });
  r.get('/api/me', (req) => {
    const user = auth(req);
    return { user, teams: myTeams(user),
      devices: db.prepare('SELECT id, device AS name, last_seen AS lastSeen, id = ? AS current FROM tokens WHERE user_id = ? ORDER BY last_seen DESC')
        .all(user.tokenId, user.id).map((d: any) => ({ ...d, current: !!d.current })) };
  });
  r.patch('/api/me', async (req) => {
    const user = auth(req), b = await body(req);
    const me = row('users', user.id, 'User');
    const changesLogin = b.email !== undefined || b.password !== undefined;
    if (changesLogin && !checkPassword(String(b.currentPassword ?? ''), me.pass)) throw new HttpError(403, 'Current password is wrong');
    if (b.email !== undefined) {
      if (!validEmail(b.email)) throw new HttpError(400, 'Valid email required');
      if (db.prepare('SELECT 1 FROM users WHERE email = ? AND id != ?').get(b.email, user.id)) throw new HttpError(409, 'Email already in use');
    }
    if (b.password !== undefined) validPassword(b.password);
    db.prepare('UPDATE users SET name = COALESCE(?, name), email = COALESCE(?, email), pass = COALESCE(?, pass), must_change = CASE WHEN ? THEN 0 ELSE must_change END WHERE id = ?')
      .run(str(b.name, 80) || null, b.email ?? null, b.password ? hashPassword(b.password) : null, b.password ? 1 : 0, user.id);
    if (b.password) db.prepare('DELETE FROM tokens WHERE user_id = ? AND id != ?').run(user.id, user.tokenId); // sign out other devices
    return userJson(row('users', user.id, 'User'));
  });
  r.del('/api/devices/:id', (req, res) => {
    const user = auth(req);
    db.prepare('DELETE FROM tokens WHERE id = ? AND user_id = ?').run(req.params.id, user.id);
    noContent(res);
  });

  // --- users (admins manage; members see people they share a team with)
  const userOut = (u: Row) => ({ ...userJson(u), active: !!u.active, created: u.created,
    teams: db.prepare('SELECT t.id, t.name, m.role FROM team_members m JOIN teams t ON t.id = m.team_id WHERE m.user_id = ?').all(u.id) });
  r.get('/api/users', (req) => {
    const user = auth(req);
    if (isAdmin(user)) return (db.prepare('SELECT * FROM users ORDER BY name').all() as Row[]).map(userOut);
    return db.prepare(`SELECT DISTINCT u.id, u.name, u.email FROM users u JOIN team_members m ON m.user_id = u.id
      WHERE u.active = 1 AND m.team_id IN (SELECT team_id FROM team_members WHERE user_id = ?) ORDER BY u.name`).all(user.id);
  });
  r.post('/api/users', async (req) => {
    requireAdmin(auth(req));
    const b = await body(req);
    if (!validEmail(b.email)) throw new HttpError(400, 'Valid email required');
    validPassword(b.password);
    if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(b.email)) throw new HttpError(409, 'Email already in use');
    const id = newId();
    db.prepare('INSERT INTO users(id, name, email, pass, role, must_change, created) VALUES(?,?,?,?,?,?,?)')
      .run(id, str(b.name, 80) || b.email.split('@')[0], b.email, hashPassword(b.password), b.role === 'admin' ? 'admin' : 'member', b.mustChangePassword === false ? 0 : 1, now());
    return userOut(row('users', id, 'User'));
  });
  r.patch('/api/users/:id', async (req) => {
    const me = auth(req);
    requireAdmin(me);
    const u = row('users', req.params.id, 'User'), b = await body(req);
    const role = b.role === undefined ? undefined : b.role === 'admin' ? 'admin' : 'member';
    const active = typeof b.active === 'boolean' ? (b.active ? 1 : 0) : undefined;
    const losesAdmin = u.role === 'admin' && u.active && (role === 'member' || active === 0);
    if (losesAdmin && activeAdmins() <= 1) throw new HttpError(409, 'Keep at least one active admin');
    if (b.email !== undefined) {
      if (!validEmail(b.email)) throw new HttpError(400, 'Valid email required');
      if (db.prepare('SELECT 1 FROM users WHERE email = ? AND id != ?').get(b.email, u.id)) throw new HttpError(409, 'Email already in use');
    }
    if (b.password !== undefined) validPassword(b.password);
    db.prepare(`UPDATE users SET name = COALESCE(?, name), email = COALESCE(?, email), role = COALESCE(?, role), active = COALESCE(?, active),
      pass = COALESCE(?, pass), must_change = CASE WHEN ? THEN 1 ELSE must_change END WHERE id = ?`)
      .run(str(b.name, 80) || null, b.email ?? null, role ?? null, active ?? null, b.password ? hashPassword(b.password) : null,
        b.password && u.id !== me.id ? 1 : 0, u.id);
    if (active === 0 || b.password) db.prepare('DELETE FROM tokens WHERE user_id = ?').run(u.id);
    if (role !== undefined || active !== undefined) accessChanged(db);
    return userOut(row('users', u.id, 'User'));
  });
  r.del('/api/users/:id', (req, res) => {
    const me = auth(req);
    requireAdmin(me);
    const u = row('users', req.params.id, 'User');
    if (u.id === me.id) throw new HttpError(409, 'You cannot delete your own account');
    if (u.role === 'admin' && u.active && activeAdmins() <= 1) throw new HttpError(409, 'Keep at least one active admin');
    db.prepare('DELETE FROM users WHERE id = ?').run(u.id);
    accessChanged(db);
    noContent(res);
  });

  // --- teams
  const teamOut = (id: string) => teamJson(db, row('teams', id, 'Team'));
  r.get('/api/teams', (req) => {
    const user = auth(req);
    const rows = isAdmin(user) ? db.prepare('SELECT * FROM teams ORDER BY name').all()
      : db.prepare('SELECT t.* FROM teams t JOIN team_members m ON m.team_id = t.id WHERE m.user_id = ? ORDER BY t.name').all(user.id);
    return (rows as Row[]).map((t) => teamJson(db, t));
  });
  r.post('/api/teams', async (req) => {
    requireAdmin(auth(req));
    const b = await body(req), name = str(b.name, 80);
    if (!name) throw new HttpError(400, 'Team name required');
    const id = newId();
    db.prepare('INSERT INTO teams(id, name, color, created, seq) VALUES(?,?,?,?,?)').run(id, name, color(b.color) ?? null, now(), nextSeq(db));
    return teamOut(id);
  });
  r.patch('/api/teams/:id', async (req) => {
    requireTeam(db, auth(req), row('teams', req.params.id, 'Team').id, 'manager');
    const b = await body(req);
    patch(db, 'teams', req.params.id, { name: str(b.name, 80) || undefined, color: color(b.color) });
    return teamOut(req.params.id);
  });
  r.del('/api/teams/:id', (req, res) => {
    requireAdmin(auth(req));
    row('teams', req.params.id, 'Team');
    if (db.prepare('SELECT 1 FROM projects WHERE team_id = ?').get(req.params.id)) throw new HttpError(409, 'Move or delete this team’s projects first');
    db.prepare('DELETE FROM teams WHERE id = ?').run(req.params.id);
    tombstone(db, 'team', req.params.id);
    accessChanged(db);
    noContent(res);
  });
  r.put('/api/teams/:id/members/:userId', async (req) => {
    const team = row('teams', req.params.id, 'Team');
    requireTeam(db, auth(req), team.id, 'manager');
    row('users', req.params.userId, 'User');
    const b = await body(req), role = TEAM_ROLES.includes(b.role) ? b.role : 'editor';
    db.prepare(`INSERT INTO team_members(team_id, user_id, role) VALUES(?,?,?) ON CONFLICT(team_id, user_id) DO UPDATE SET role = excluded.role`)
      .run(team.id, req.params.userId, role);
    db.prepare('UPDATE teams SET seq = ? WHERE id = ?').run(nextSeq(db), team.id);
    accessChanged(db);
    return teamOut(team.id);
  });
  r.del('/api/teams/:id/members/:userId', (req) => {
    const team = row('teams', req.params.id, 'Team');
    requireTeam(db, auth(req), team.id, 'manager');
    db.prepare('DELETE FROM team_members WHERE team_id = ? AND user_id = ?').run(team.id, req.params.userId);
    db.prepare('UPDATE teams SET seq = ? WHERE id = ?').run(nextSeq(db), team.id);
    accessChanged(db);
    return teamOut(team.id);
  });

  // --- clients
  const visibleClients = (u: User) => (isAdmin(u) ? db.prepare('SELECT * FROM clients ORDER BY name').all()
    : db.prepare(`SELECT * FROM clients WHERE team_id IN (SELECT team_id FROM team_members WHERE user_id = ?)
        OR id IN (SELECT client_id FROM projects WHERE team_id IN (SELECT team_id FROM team_members WHERE user_id = ?)) ORDER BY name`).all(u.id, u.id)) as Row[];
  const clientFields = (b: any) => ({ name: str(b.name, 120) || undefined, contact: str(b.contact, 120), email: str(b.email, 200),
    phone: str(b.phone, 60), notes: str(b.notes, 4000) });
  r.get('/api/clients', (req) => visibleClients(auth(req)).map(clientJson));
  r.post('/api/clients', async (req) => {
    const user = auth(req), b = await body(req), f = clientFields(b);
    if (!f.name) throw new HttpError(400, 'Client name required');
    if (b.teamId) requireTeam(db, user, row('teams', b.teamId, 'Team').id, 'manager'); else requireAdmin(user); // shared clients: admins only
    const id = newId();
    db.prepare('INSERT INTO clients(id, name, contact, email, phone, notes, team_id, created, seq) VALUES(?,?,?,?,?,?,?,?,?)')
      .run(id, f.name, f.contact ?? '', f.email ?? '', f.phone ?? '', f.notes ?? '', b.teamId || null, now(), nextSeq(db));
    return clientJson(row('clients', id, 'Client'));
  });
  r.patch('/api/clients/:id', async (req) => {
    const user = auth(req), c = row('clients', req.params.id, 'Client'), b = await body(req);
    if (c.team_id) requireTeam(db, user, c.team_id, 'manager'); else requireAdmin(user);
    if (b.teamId !== undefined) { if (b.teamId) requireTeam(db, user, row('teams', b.teamId, 'Team').id, 'manager'); else requireAdmin(user); }
    patch(db, 'clients', c.id, { ...clientFields(b), team_id: b.teamId === undefined ? undefined : b.teamId || null });
    if (b.teamId !== undefined) accessChanged(db);
    return clientJson(row('clients', c.id, 'Client'));
  });
  r.del('/api/clients/:id', (req, res) => {
    const user = auth(req), c = row('clients', req.params.id, 'Client');
    if (c.team_id) requireTeam(db, user, c.team_id, 'manager'); else requireAdmin(user);
    db.prepare('DELETE FROM clients WHERE id = ?').run(c.id); // projects keep going without a client
    db.prepare('UPDATE projects SET seq = ? WHERE client_id IS NULL').run(nextSeq(db));
    tombstone(db, 'client', c.id);
    noContent(res);
  });

  // --- projects
  const projectFields = (b: any) => ({ name: str(b.name, 120) || undefined, status: STATUSES.includes(b.status) ? b.status : undefined,
    starts_on: day(b.startsOn), due_on: day(b.dueOn), description: str(b.description, 8000), color: color(b.color), tags: tagList(b.tags) });
  const checkClient = (clientId: unknown) => { if (clientId) row('clients', String(clientId), 'Client'); };
  r.get('/api/projects', (req) => {
    const user = auth(req);
    const rows = isAdmin(user) ? db.prepare('SELECT * FROM projects ORDER BY name').all()
      : db.prepare('SELECT * FROM projects WHERE team_id IN (SELECT team_id FROM team_members WHERE user_id = ?) ORDER BY name').all(user.id);
    return (rows as Row[]).map((p) => projectJson(db, p));
  });
  r.post('/api/projects', async (req) => {
    const user = auth(req), b = await body(req), f = projectFields(b);
    if (!f.name) throw new HttpError(400, 'Project name required');
    requireTeam(db, user, row('teams', String(b.teamId ?? ''), 'Team').id, 'manager');
    checkClient(b.clientId);
    const id = newId();
    db.prepare(`INSERT INTO projects(id, name, client_id, team_id, status, starts_on, due_on, description, color, tags, created, seq)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, f.name, b.clientId || null, b.teamId, f.status ?? 'planning', f.starts_on ?? null,
      f.due_on ?? null, f.description ?? '', f.color ?? null, JSON.stringify(f.tags ?? []), now(), nextSeq(db));
    return projectJson(db, row('projects', id, 'Project'));
  });
  r.patch('/api/projects/:id', async (req) => {
    const user = auth(req), p = row('projects', req.params.id, 'Project'), b = await body(req);
    requireTeam(db, user, p.team_id, 'manager');
    if (b.teamId !== undefined && b.teamId !== p.team_id) requireTeam(db, user, row('teams', String(b.teamId), 'Team').id, 'manager');
    if (b.clientId !== undefined) checkClient(b.clientId);
    patch(db, 'projects', p.id, { ...projectFields(b), client_id: b.clientId === undefined ? undefined : b.clientId || null,
      team_id: b.teamId === undefined || b.teamId === p.team_id ? undefined : b.teamId });
    if (b.teamId !== undefined && b.teamId !== p.team_id) accessChanged(db);
    return projectJson(db, row('projects', p.id, 'Project'));
  });
  r.del('/api/projects/:id', (req, res) => {
    const user = auth(req), p = row('projects', req.params.id, 'Project');
    requireTeam(db, user, p.team_id, 'manager');
    const seq = nextSeq(db);
    db.prepare('UPDATE shoots SET project_id = NULL, seq = ? WHERE project_id = ?').run(seq, p.id); // shoots go back to the Inbox
    db.prepare('DELETE FROM projects WHERE id = ?').run(p.id);
    tombstone(db, 'project', p.id);
    accessChanged(db);
    noContent(res);
  });
}
