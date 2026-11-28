// Copy a database of the SQLite version (<data>/hangar.db) into the empty, migrated Postgres database in DATABASE_URL.
// Ids, password and token hashes, sync seqs, the share-cookie secret and the Trash are kept, so signed-in apps,
// their caches and share links keep working. Usage: npm run migrate:sqlite -- /path/to/hangar.db
import { DatabaseSync } from 'node:sqlite';
import { existsSync } from 'node:fs';
import pg from 'pg';

type Row = Record<string, any>;
const file = process.argv[2];
if (!file || !existsSync(file)) { console.error('Usage: npm run migrate:sqlite -- /path/to/hangar.db'); process.exit(1); }
if (!process.env.DATABASE_URL) { console.error('Set DATABASE_URL to the new Postgres database'); process.exit(1); }

const lite = new DatabaseSync(file, { readOnly: true });
const has = (table: string) => !!lite.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`).get(table);
const rows = (table: string, order = 'rowid') => (has(table) ? lite.prepare(`SELECT * FROM ${table} ORDER BY ${order}`).all() as Row[] : []);

const ts = (v: unknown) => (v == null || v === '' ? null : new Date(String(v)).toISOString()); // stored as UTC, like Prisma does
const json = (v: unknown, fallback = '[]') => (typeof v === 'string' && v ? v : fallback);
const bool = (v: unknown) => !!Number(v);
const role = (r: string) => (r === 'admin' || r === 'owner' ? 'admin' : 'member'); // same normalization as the old server

/** Old snapshot rows (snake_case, SQLite types) → the Prisma shapes the new Trash restores from. */
const shootOut = (s: Row) => ({ id: s.id, name: s.name, place: s.place ?? null, startAt: ts(s.start_at), endAt: ts(s.end_at), lat: s.lat ?? null,
  lon: s.lon ?? null, folder: s.folder, tags: JSON.parse(json(s.tags)), notes: s.notes ?? '', projectId: s.project_id ?? null,
  createdById: s.created_by ?? null, seq: s.seq });
const assetOut = (a: Row) => ({ id: a.id, shootId: a.shoot_id, kind: a.kind, fileName: a.file_name, relPath: a.rel_path, size: Number(a.size),
  sha256: a.sha256, make: a.make, model: a.model, capturedAt: ts(a.captured_at), duration: a.duration ?? null, width: a.width ?? null,
  height: a.height ?? null, fps: a.fps ?? null, codec: a.codec ?? null, bitDepth: a.bit_depth ?? null, colorProfile: a.color_profile ?? null,
  lat: a.lat ?? null, lon: a.lon ?? null, rating: a.rating, rejected: bool(a.rejected), notes: a.notes ?? '', tags: JSON.parse(json(a.tags)),
  markers: JSON.parse(json(a.markers)), hasProxy: bool(a.has_proxy), hasPoster: bool(a.has_poster), seq: a.seq });
const shareOut = (s: Row) => ({ token: s.token, shootId: s.shoot_id, minRating: s.min_rating, expiresAt: ts(s.expires_at), pass: s.pass ?? null,
  download: s.download, createdById: s.created_by, createdAt: ts(s.created) });

const tables: [table: string, source: Row[], map: (r: Row) => Row][] = [
  ['users', rows('users'), (u) => ({ id: u.id, name: u.name, email: u.email, pass: u.pass, role: role(u.role), must_change: bool(u.must_change ?? 0),
    active: bool(u.active ?? 1), created_at: ts(u.created), updated_at: ts(u.created) })],
  ['tokens', rows('tokens'), (t) => ({ id: t.id, hash: t.hash, user_id: t.user_id, device: t.device, last_seen: ts(t.last_seen),
    created_at: ts(t.last_seen), updated_at: ts(t.last_seen) })],
  ['teams', rows('teams'), (t) => ({ id: t.id, name: t.name, color: t.color, seq: t.seq, created_at: ts(t.created), updated_at: ts(t.created) })],
  ['team_members', rows('team_members'), (m) => ({ team_id: m.team_id, user_id: m.user_id, role: m.role, updated_at: ts(new Date()) })],
  ['clients', rows('clients'), (c) => ({ id: c.id, name: c.name, contact: c.contact, email: c.email, phone: c.phone, notes: c.notes,
    team_id: c.team_id, seq: c.seq, created_at: ts(c.created), updated_at: ts(c.created) })],
  ['projects', rows('projects'), (p) => ({ id: p.id, name: p.name, client_id: p.client_id, team_id: p.team_id, status: p.status, starts_on: p.starts_on,
    due_on: p.due_on, description: p.description, color: p.color, tags: json(p.tags), seq: p.seq, created_at: ts(p.created), updated_at: ts(p.created) })],
  ['shoots', rows('shoots'), (s) => ({ id: s.id, name: s.name, place: s.place, start_at: ts(s.start_at), end_at: ts(s.end_at), lat: s.lat, lon: s.lon,
    folder: s.folder, tags: json(s.tags), notes: s.notes ?? '', project_id: s.project_id ?? null, created_by: s.created_by ?? null, seq: s.seq,
    updated_at: ts(new Date()) })],
  ['assets', rows('assets'), (a) => ({ id: a.id, shoot_id: a.shoot_id, kind: a.kind, file_name: a.file_name, rel_path: a.rel_path, size: a.size,
    sha256: a.sha256, make: a.make, model: a.model, captured_at: ts(a.captured_at), duration: a.duration, width: a.width, height: a.height, fps: a.fps,
    codec: a.codec, bit_depth: a.bit_depth, color_profile: a.color_profile, lat: a.lat, lon: a.lon, rating: a.rating, rejected: bool(a.rejected),
    notes: a.notes, tags: json(a.tags), markers: json(a.markers), has_proxy: bool(a.has_proxy), has_poster: bool(a.has_poster), seq: a.seq,
    updated_at: ts(new Date()) })],
  ['tombstones', rows('tombstones', 'seq'), (t) => ({ seq: t.seq, entity: t.entity, entity_id: t.id, updated_at: ts(new Date()) })],
  ['jobs', rows('jobs', 'id'), (j) => ({ id: j.id, path: j.path, status: j.status, result: j.result, error: j.error, user_id: j.user_id ?? null,
    created_at: ts(j.created), updated_at: ts(j.updated) })],
  ['uploads', rows('uploads'), (u) => ({ id: u.id, name: u.name, size: u.size, user_id: u.user_id, modified_at: ts(u.modified_at),
    created_at: ts(u.created), updated_at: ts(u.created) })],
  ['shares', rows('shares'), (s) => ({ token: s.token, shoot_id: s.shoot_id, min_rating: s.min_rating, expires_at: ts(s.expires_at), pass: s.pass,
    download: s.download, created_by: s.created_by, created_at: ts(s.created), updated_at: ts(s.created) })],
  ['trash', rows('trash'), (t) => {
    const d = JSON.parse(t.data);
    const data = { shoot: shootOut(d.shoot), assets: d.assets.map(assetOut), shares: d.shares.map(shareOut), files: d.files };
    return { id: t.id, kind: t.kind, label: t.label, data: JSON.stringify(data), size: t.size, deleted_by: t.deleted_by,
      deleted_at: ts(t.deleted_at), created_at: ts(t.deleted_at), updated_at: ts(t.deleted_at) };
  }],
  ['meta', rows('meta'), (m) => ({ k: m.k, v: String(m.v), updated_at: ts(new Date()) })],
];

const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
try {
  const users = await db.query('SELECT COUNT(*)::int AS n FROM users');
  if (users.rows[0].n > 0) throw new Error('The Postgres database already has users: migrate into an empty database (fresh `prisma migrate deploy`).');
  await db.query('BEGIN');
  await db.query(`DELETE FROM meta`); // the migration seeds seq = 0; the old value replaces it
  for (const [table, source, map] of tables) {
    for (const r of source.map(map)) {
      const keys = Object.keys(r);
      await db.query(`INSERT INTO ${table} (${keys.map((k) => `"${k}"`).join(', ')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')})`,
        keys.map((k) => (typeof r[k] === 'bigint' ? r[k].toString() : r[k])));
    }
    console.log(`${table}: ${source.length}`);
  }
  await db.query(`INSERT INTO meta (k, v, updated_at) VALUES ('seq', '0', now()) ON CONFLICT (k) DO NOTHING`);
  await db.query(`SELECT setval(pg_get_serial_sequence('jobs', 'id'), GREATEST((SELECT MAX(id) FROM jobs), 1), (SELECT MAX(id) FROM jobs) IS NOT NULL)`);
  await db.query('COMMIT');
  console.log('Done. Start the new server against this database.');
} catch (e) {
  await db.query('ROLLBACK').catch(() => {});
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
} finally {
  await db.end();
  lite.close();
}
