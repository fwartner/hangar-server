import { join, dirname, relative } from 'node:path';
import { rm, mkdir, rename } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { type Db, newId, now, nextSeq, touchShoot } from './db.ts';
import { HttpError, type Router, type Req } from './http.ts';
import { requireUser } from './auth.ts';
import { type User, isAdmin, teamRole, shootRow, tombstone, requireSeeShoot } from './access.ts';
import { moveFile, sidecarsOf, uniquePath } from './importer.ts';
import type { Config } from './config.ts';

type Row = Record<string, any>;
type Moved = { from: string; to: string }; // paths relative to library/cache root

/**
 * Deleting footage moves it into the Trash: rows are snapshotted, files moved to <library>/.trash/<id> and
 * <cache>/.trash/<id>. Every app drops it at once (tombstones); restoring puts everything back; after
 * HANGAR_TRASH_DAYS the trash entry and its files are removed for good.
 */
export function canDeleteShoot(db: Db, u: User, s: Row) {
  if (isAdmin(u)) return true;
  if (!s.project_id) return s.created_by === u.id; // own uploads while still in the Inbox
  const team = (db.prepare('SELECT team_id FROM projects WHERE id = ?').get(s.project_id) as Row | undefined)?.team_id;
  return teamRole(db, u, team) === 'manager';
}

function requireDelete(db: Db, u: User, s: Row) {
  requireSeeShoot(db, u, s);
  if (!canDeleteShoot(db, u, s)) throw new HttpError(403, 'Only admins and team managers can delete footage');
}

async function stash(cfg: Config, trashId: string, assets: Row[]) {
  const library: Moved[] = [], cache: Moved[] = [];
  for (const a of assets) {
    const original = join(cfg.library, a.rel_path);
    for (const f of [original, ...await sidecarsOf(original)]) {
      if (!existsSync(f)) continue;
      const to = join('.trash', trashId, relative(cfg.library, f));
      await moveFile(f, join(cfg.library, to));
      library.push({ from: to, to: relative(cfg.library, f) });
    }
    const derived = join(cfg.cache, a.id);
    if (existsSync(derived)) {
      const to = join('.trash', trashId, a.id);
      await mkdir(dirname(join(cfg.cache, to)), { recursive: true });
      await rename(derived, join(cfg.cache, to));
      cache.push({ from: to, to: a.id });
    }
  }
  return { library, cache };
}

/** Move the given asset rows (all from one shoot) to the Trash. Deletes the shoot too when it ends up empty. */
export async function trashAssets(db: Db, cfg: Config, user: User, shoot: Row, assets: Row[], label: string) {
  const id = newId();
  const files = await stash(cfg, id, assets);
  const remaining = (db.prepare('SELECT COUNT(*) AS n FROM assets WHERE shoot_id = ?').get(shoot.id) as Row).n - assets.length;
  const shares = remaining ? [] : db.prepare('SELECT * FROM shares WHERE shoot_id = ?').all(shoot.id);
  db.prepare('INSERT INTO trash(id, kind, label, data, size, deleted_by, deleted_at) VALUES(?,?,?,?,?,?,?)')
    .run(id, remaining ? 'clips' : 'shoot', label, JSON.stringify({ shoot, assets, shares, files }),
      assets.reduce((n, a) => n + a.size, 0), user.id, now());
  for (const a of assets) {
    db.prepare('DELETE FROM assets WHERE id = ?').run(a.id);
    tombstone(db, 'asset', a.id);
  }
  if (remaining) touchShoot(db, shoot.id);
  else {
    db.prepare('DELETE FROM shoots WHERE id = ?').run(shoot.id); // shares go with it (restored with the shoot)
    tombstone(db, 'shoot', shoot.id);
    if (shoot.project_id) db.prepare('UPDATE projects SET seq = ? WHERE id = ?').run(nextSeq(db), shoot.project_id);
  }
  return id;
}

const insertRow = (db: Db, table: string, row: Row) => {
  const keys = Object.keys(row);
  db.prepare(`INSERT INTO ${table}(${keys.join(', ')}) VALUES(${keys.map(() => '?').join(', ')})`).run(...keys.map((k) => row[k]));
};

export async function restore(db: Db, cfg: Config, trashId: string) {
  const t = db.prepare('SELECT * FROM trash WHERE id = ?').get(trashId) as Row | undefined;
  if (!t) throw new HttpError(404, 'Not in the Trash');
  const { shoot, assets, shares, files } = JSON.parse(t.data);
  for (const a of assets) {
    if (db.prepare('SELECT 1 FROM assets WHERE sha256 = ?').get(a.sha256)) throw new HttpError(409, `${a.file_name} was imported again meanwhile`);
  }
  const relocated = new Map<string, string>();
  for (const f of files.library as Moved[]) {
    const target = await uniquePath(join(cfg.library, f.to));
    await moveFile(join(cfg.library, f.from), target);
    relocated.set(f.to, relative(cfg.library, target));
  }
  for (const f of files.cache as Moved[]) {
    if (existsSync(join(cfg.cache, f.from))) await rename(join(cfg.cache, f.from), join(cfg.cache, f.to)).catch(() => {});
  }
  if (!db.prepare('SELECT 1 FROM shoots WHERE id = ?').get(shoot.id)) {
    const projectExists = shoot.project_id && db.prepare('SELECT 1 FROM projects WHERE id = ?').get(shoot.project_id);
    insertRow(db, 'shoots', { ...shoot, project_id: projectExists ? shoot.project_id : null, seq: nextSeq(db) });
    for (const s of shares) insertRow(db, 'shares', s);
  }
  for (const a of assets) insertRow(db, 'assets', { ...a, rel_path: relocated.get(a.rel_path) ?? a.rel_path, seq: nextSeq(db) });
  touchShoot(db, shoot.id);
  db.prepare('DELETE FROM trash WHERE id = ?').run(trashId);
  await rm(join(cfg.library, '.trash', trashId), { recursive: true, force: true });
  await rm(join(cfg.cache, '.trash', trashId), { recursive: true, force: true });
  return shoot.id as string;
}

export async function purge(db: Db, cfg: Config, trashId: string) {
  db.prepare('DELETE FROM trash WHERE id = ?').run(trashId);
  await rm(join(cfg.library, '.trash', trashId), { recursive: true, force: true });
  await rm(join(cfg.cache, '.trash', trashId), { recursive: true, force: true });
}

/** Remove trash entries older than cfg.trashDays. Run hourly. */
export async function sweepTrash(db: Db, cfg: Config) {
  const cutoff = new Date(Date.now() - cfg.trashDays * 864e5).toISOString();
  for (const t of db.prepare('SELECT id FROM trash WHERE deleted_at < ?').all(cutoff) as Row[]) await purge(db, cfg, t.id);
}

export function trashRoutes(r: Router, db: Db, cfg: Config) {
  const auth = (req: Req) => requireUser(db, req, req.query);
  const entry = (t: Row) => {
    const d = JSON.parse(t.data);
    return { id: t.id, kind: t.kind, label: t.label, shootId: d.shoot.id, shootName: d.shoot.name, clipCount: d.assets.length,
      size: t.size, deletedBy: t.deleted_by, deletedAt: t.deleted_at,
      purgeAt: new Date(Date.parse(t.deleted_at) + cfg.trashDays * 864e5).toISOString() };
  };
  const mine = (u: User, t: Row) => isAdmin(u) || t.deleted_by === u.id;

  r.del('/api/assets/:id', async (req, res) => {
    const user = auth(req);
    const a = db.prepare('SELECT * FROM assets WHERE id = ?').get(req.params.id) as Row | undefined;
    if (!a) throw new HttpError(404, 'Clip not found');
    const s = shootRow(db, a.shoot_id);
    requireDelete(db, user, s);
    await trashAssets(db, cfg, user, s, [a], a.file_name);
    res.writeHead(204).end();
  });
  r.del('/api/shoots/:id', async (req, res) => {
    const user = auth(req), s = shootRow(db, req.params.id);
    requireDelete(db, user, s);
    const assets = db.prepare('SELECT * FROM assets WHERE shoot_id = ?').all(s.id) as Row[];
    if (assets.length) await trashAssets(db, cfg, user, s, assets, s.name);
    else { db.prepare('DELETE FROM shoots WHERE id = ?').run(s.id); tombstone(db, 'shoot', s.id); }
    res.writeHead(204).end();
  });
  r.get('/api/trash', (req) => {
    const user = auth(req);
    return (db.prepare('SELECT * FROM trash ORDER BY deleted_at DESC').all() as Row[]).filter((t) => mine(user, t)).map(entry);
  });
  r.post('/api/trash/:id/restore', async (req) => {
    const user = auth(req), t = db.prepare('SELECT * FROM trash WHERE id = ?').get(req.params.id) as Row | undefined;
    if (!t || !mine(user, t)) throw new HttpError(404, 'Not in the Trash');
    return { shootId: await restore(db, cfg, t.id) };
  });
  r.del('/api/trash/:id', async (req, res) => {
    const user = auth(req);
    if (!isAdmin(user)) throw new HttpError(403, 'Only admins can empty the Trash');
    if (!db.prepare('SELECT 1 FROM trash WHERE id = ?').get(req.params.id)) throw new HttpError(404, 'Not in the Trash');
    await purge(db, cfg, req.params.id);
    res.writeHead(204).end();
  });
}
