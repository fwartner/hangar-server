import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';

// ponytail: SQLite via node:sqlite — single home server, one process. Move to Postgres only if many writers ever share it.
export type Db = DatabaseSync;

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  pass TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'viewer', created TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS tokens (
  id TEXT PRIMARY KEY, hash TEXT NOT NULL UNIQUE, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device TEXT NOT NULL, last_seen TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS shoots (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, place TEXT, start_at TEXT NOT NULL, end_at TEXT NOT NULL,
  lat REAL, lon REAL, folder TEXT NOT NULL, tags TEXT NOT NULL DEFAULT '[]', seq INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS assets (
  id TEXT PRIMARY KEY, shoot_id TEXT NOT NULL REFERENCES shoots(id), kind TEXT NOT NULL,
  file_name TEXT NOT NULL, rel_path TEXT NOT NULL UNIQUE, size INTEGER NOT NULL, sha256 TEXT NOT NULL UNIQUE,
  make TEXT NOT NULL, model TEXT NOT NULL, captured_at TEXT NOT NULL, duration REAL, width INTEGER, height INTEGER,
  fps REAL, codec TEXT, bit_depth INTEGER, color_profile TEXT, lat REAL, lon REAL,
  rating INTEGER NOT NULL DEFAULT 0, rejected INTEGER NOT NULL DEFAULT 0, notes TEXT NOT NULL DEFAULT '',
  tags TEXT NOT NULL DEFAULT '[]', markers TEXT NOT NULL DEFAULT '[]',
  has_proxy INTEGER NOT NULL DEFAULT 0, has_poster INTEGER NOT NULL DEFAULT 0, seq INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS assets_shoot ON assets(shoot_id);
CREATE INDEX IF NOT EXISTS assets_seq ON assets(seq);
CREATE INDEX IF NOT EXISTS shoots_seq ON shoots(seq);
CREATE TABLE IF NOT EXISTS tombstones (seq INTEGER PRIMARY KEY, entity TEXT NOT NULL, id TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, path TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'waiting',
  result TEXT, error TEXT, created TEXT NOT NULL, updated TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS uploads (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, size INTEGER NOT NULL, user_id TEXT NOT NULL, created TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS shares (
  token TEXT PRIMARY KEY, shoot_id TEXT NOT NULL REFERENCES shoots(id) ON DELETE CASCADE, min_rating INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT, pass TEXT, download TEXT NOT NULL DEFAULT 'proxy', created_by TEXT NOT NULL, created TEXT NOT NULL);
`;

const ORG_SCHEMA = `
CREATE TABLE IF NOT EXISTS teams (id TEXT PRIMARY KEY, name TEXT NOT NULL, color TEXT, created TEXT NOT NULL, seq INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS team_members (
  team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'editor', PRIMARY KEY (team_id, user_id));
CREATE TABLE IF NOT EXISTS clients (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, contact TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '', team_id TEXT REFERENCES teams(id) ON DELETE SET NULL, created TEXT NOT NULL, seq INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, client_id TEXT REFERENCES clients(id) ON DELETE SET NULL,
  team_id TEXT NOT NULL REFERENCES teams(id), status TEXT NOT NULL DEFAULT 'planning', starts_on TEXT, due_on TEXT,
  description TEXT NOT NULL DEFAULT '', color TEXT, tags TEXT NOT NULL DEFAULT '[]', created TEXT NOT NULL, seq INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS projects_team ON projects(team_id);
CREATE TABLE IF NOT EXISTS trash (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL, label TEXT NOT NULL, data TEXT NOT NULL, size INTEGER NOT NULL,
  deleted_by TEXT, deleted_at TEXT NOT NULL);
`;

/** Columns added after v0.1: added in place so existing databases keep working. */
const COLUMNS: [table: string, column: string, def: string][] = [
  ['users', 'must_change', 'INTEGER NOT NULL DEFAULT 0'],
  ['users', 'active', 'INTEGER NOT NULL DEFAULT 1'],
  ['shoots', 'project_id', 'TEXT REFERENCES projects(id) ON DELETE SET NULL'],
  ['shoots', 'notes', "TEXT NOT NULL DEFAULT ''"],
  ['shoots', 'created_by', 'TEXT'],
  ['jobs', 'user_id', 'TEXT'],
  ['uploads', 'modified_at', 'TEXT'],
];

export function openDb(file: string): Db {
  const db = new DatabaseSync(file);
  db.exec(SCHEMA);
  db.exec(ORG_SCHEMA);
  for (const [table, column, def] of COLUMNS) {
    const has = (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).some((c) => c.name === column);
    if (!has) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${def}`);
  }
  db.exec(`UPDATE users SET role = 'admin' WHERE role = 'owner'; UPDATE users SET role = 'member' WHERE role NOT IN ('admin', 'member');`);
  return db;
}

export const now = () => new Date().toISOString();
export const newId = () => randomUUID();

const listeners = new Set<(seq: number) => void>();
export const onChange = (fn: (seq: number) => void) => { listeners.add(fn); return () => listeners.delete(fn); };

/** Next sync sequence number; every write that clients must see takes one. */
export function nextSeq(db: Db): number {
  const row = db.prepare(`INSERT INTO meta(k, v) VALUES('seq', '1')
    ON CONFLICT(k) DO UPDATE SET v = CAST(v AS INTEGER) + 1 RETURNING CAST(v AS INTEGER) AS seq`).get() as { seq: number };
  queueMicrotask(() => listeners.forEach((fn) => fn(row.seq)));
  return row.seq;
}

export function currentSeq(db: Db): number {
  const row = db.prepare(`SELECT CAST(v AS INTEGER) AS seq FROM meta WHERE k = 'seq'`).get() as { seq: number } | undefined;
  return row?.seq ?? 0;
}

type Row = Record<string, any>;

/** Camera rolls of a shoot: most clips first, ties by first capture. A, B, C… */
export function rollsFor(db: Db, shootId: string) {
  const rows = db.prepare(`SELECT make, model, COUNT(*) AS count, MIN(captured_at) AS first FROM assets
    WHERE shoot_id = ? GROUP BY make, model ORDER BY count DESC, first ASC`).all(shootId) as Row[];
  return rows.map((r, i) => ({ roll: String.fromCharCode(65 + Math.min(i, 25)), make: r.make, model: r.model, count: r.count }));
}

export function shootJson(db: Db, r: Row) {
  const agg = db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(duration), 0) AS runtime, COALESCE(SUM(size), 0) AS size
    FROM assets WHERE shoot_id = ?`).get(r.id) as Row;
  return {
    id: r.id, name: r.name, place: r.place ?? null, startAt: r.start_at, endAt: r.end_at,
    cameras: rollsFor(db, r.id), assetCount: agg.n, runtime: Math.round(agg.runtime), size: agg.size,
    tags: JSON.parse(r.tags), folder: r.folder, projectId: r.project_id ?? null, notes: r.notes ?? '',
    createdBy: r.created_by ?? null, seq: r.seq,
  };
}

export function assetJson(r: Row, rolls: { roll: string; make: string; model: string }[]) {
  const roll = rolls.find((c) => c.make === r.make && c.model === r.model)?.roll ?? 'A';
  return {
    id: r.id, shootId: r.shoot_id, kind: r.kind, fileName: r.file_name, relPath: r.rel_path, size: r.size, sha256: r.sha256,
    camera: { make: r.make, model: r.model, roll }, capturedAt: r.captured_at, duration: r.duration, width: r.width,
    height: r.height, fps: r.fps, codec: r.codec, bitDepth: r.bit_depth, colorProfile: r.color_profile,
    gps: r.lat == null ? null : { lat: r.lat, lon: r.lon }, rating: r.rating, rejected: !!r.rejected, notes: r.notes,
    tags: JSON.parse(r.tags), markers: JSON.parse(r.markers), hasProxy: !!r.has_proxy, hasPoster: !!r.has_poster, seq: r.seq,
  };
}

export function getShoot(db: Db, id: string) {
  const r = db.prepare('SELECT * FROM shoots WHERE id = ?').get(id) as Row | undefined;
  return r && shootJson(db, r);
}

export function getAsset(db: Db, id: string) {
  const r = db.prepare('SELECT * FROM assets WHERE id = ?').get(id) as Row | undefined;
  return r && assetJson(r, rollsFor(db, r.shoot_id));
}

export function assetsOfShoot(db: Db, shootId: string) {
  const rolls = rollsFor(db, shootId);
  return (db.prepare('SELECT * FROM assets WHERE shoot_id = ? ORDER BY captured_at').all(shootId) as Row[])
    .map((r) => assetJson(r, rolls));
}

/** Bump a shoot and all its assets: camera rolls and totals may have shifted. */
export function touchShoot(db: Db, shootId: string, alsoProject: string | null = null) {
  const seq = nextSeq(db);
  db.prepare('UPDATE shoots SET seq = ? WHERE id = ?').run(seq, shootId);
  db.prepare('UPDATE assets SET seq = ? WHERE shoot_id = ?').run(seq, shootId);
  // The project's totals (shoots, clips, size) changed too; `alsoProject` = the project a shoot just left.
  db.prepare('UPDATE projects SET seq = ? WHERE id IN (SELECT project_id FROM shoots WHERE id = ?) OR id = ?').run(seq, shootId, alsoProject);
}
