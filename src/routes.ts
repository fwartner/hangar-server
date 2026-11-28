import { createWriteStream, statfsSync, readdirSync, statSync, readFileSync } from 'node:fs';
import { mkdir, stat, rename, utimes } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { randomBytes } from 'node:crypto';
import { type Db, newId, now, nextSeq, onChange, getShoot, getAsset, assetsOfShoot, touchShoot, currentSeq } from './db.ts';
import { sync, shootRow, requireSeeShoot, requireEditShoot, requireTeam, accessChanged, isAdmin, shootScope } from './access.ts';
import { orgRoutes } from './org.ts';
import { trashRoutes } from './trash.ts';
import { router, body, sendFile, json, HttpError, type Req } from './http.ts';
import { requireUser, hashPassword } from './auth.ts';
import { enqueue, posterPath, proxyPath } from './importer.ts';
import { buildFcpxml, type Preset } from './fcpxml.ts';
import { shareRoutes } from './share.ts';
import type { Config } from './config.ts';

const VERSION = '0.2.0';
const str = (v: unknown, max = 500) => (typeof v === 'string' ? v.slice(0, max) : undefined);
const tagList = (v: unknown) => Array.isArray(v) ? [...new Set(v.filter((t) => typeof t === 'string' && t.trim()).map((t) => t.trim().slice(0, 40)))].slice(0, 50) : undefined;

export function routes(db: Db, cfg: Config) {
  const r = router();
  const auth = (req: Req) => requireUser(db, req, req.query);

  r.get('/api/health', () => ({ ok: true, needsSetup: false, version: VERSION }));
  orgRoutes(r, db);
  trashRoutes(r, db, cfg);

  // --- sync
  r.get('/api/sync', (req) => sync(db, auth(req), Math.max(0, Number(req.query.get('since')) || 0)));
  r.get('/api/events', (req, res) => {
    auth(req);
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
    res.write(`data: ${JSON.stringify({ seq: currentSeq(db) })}\n\n`);
    let timer: NodeJS.Timeout | null = null;
    const off = onChange((seq) => { // coalesce bursts during imports into one event per 500 ms
      if (timer) return;
      timer = setTimeout(() => { timer = null; res.write(`data: ${JSON.stringify({ seq: Math.max(seq, currentSeq(db)) })}\n\n`); }, 500);
    });
    const ping = setInterval(() => res.write(': ping\n\n'), 25000);
    req.on('close', () => { off(); clearInterval(ping); if (timer) clearTimeout(timer); });
  });

  // --- library
  r.patch('/api/shoots/:id', async (req) => {
    const user = auth(req), s = shootRow(db, req.params.id);
    requireEditShoot(db, user, s);
    const b = await body(req), name = str(b.name, 80)?.trim(), tags = tagList(b.tags);
    let leftProject: string | null = null;
    if (name) db.prepare('UPDATE shoots SET name = ? WHERE id = ?').run(name, s.id); // folder stays: files never move after import
    if (tags) db.prepare('UPDATE shoots SET tags = ? WHERE id = ?').run(JSON.stringify(tags), s.id);
    if (typeof b.notes === 'string') db.prepare('UPDATE shoots SET notes = ? WHERE id = ?').run(b.notes.slice(0, 8000), s.id);
    if (b.projectId !== undefined && (b.projectId || null) !== s.project_id) {
      if (b.projectId) {
        const p = db.prepare('SELECT team_id FROM projects WHERE id = ?').get(String(b.projectId)) as any;
        if (!p) throw new HttpError(404, 'Project not found');
        requireTeam(db, user, p.team_id, 'editor');
      }
      db.prepare('UPDATE shoots SET project_id = ? WHERE id = ?').run(b.projectId || null, s.id);
      accessChanged(db);
      leftProject = s.project_id;
    }
    touchShoot(db, s.id, leftProject);
    return getShoot(db, s.id);
  });
  r.patch('/api/assets/:id', async (req) => {
    const user = auth(req), asset = getAsset(db, req.params.id);
    if (!asset) throw new HttpError(404, 'Clip not found');
    requireEditShoot(db, user, shootRow(db, asset.shootId));
    const b = await body(req), sets: string[] = [], vals: any[] = [];
    if (Number.isInteger(b.rating) && b.rating >= 0 && b.rating <= 5) { sets.push('rating = ?'); vals.push(b.rating); }
    if (typeof b.rejected === 'boolean') { sets.push('rejected = ?'); vals.push(b.rejected ? 1 : 0); }
    if (typeof b.notes === 'string') { sets.push('notes = ?'); vals.push(b.notes.slice(0, 2000)); }
    const tags = tagList(b.tags);
    if (tags) { sets.push('tags = ?'); vals.push(JSON.stringify(tags)); }
    if (Array.isArray(b.markers)) {
      const markers = b.markers.filter((m: any) => Number.isFinite(m?.t) && m.t >= 0).slice(0, 200)
        .map((m: any) => ({ t: Math.round(m.t * 1000) / 1000, label: String(m.label ?? '').slice(0, 200) }));
      sets.push('markers = ?'); vals.push(JSON.stringify(markers));
    }
    if (!sets.length) throw new HttpError(400, 'Nothing to change');
    db.prepare(`UPDATE assets SET ${sets.join(', ')}, seq = ? WHERE id = ?`).run(...vals, nextSeq(db), req.params.id);
    return getAsset(db, req.params.id);
  });
  const assetFile = (req: Req) => {
    const user = auth(req), a = getAsset(db, req.params.id);
    if (!a) throw new HttpError(404, 'Clip not found');
    requireSeeShoot(db, user, shootRow(db, a.shootId));
    return a;
  };
  r.get('/api/assets/:id/poster.jpg', (req, res) => sendFile(req, res, posterPath(cfg, assetFile(req).id), { cache: true }));
  r.get('/api/assets/:id/proxy.mp4', (req, res) => sendFile(req, res, proxyPath(cfg, assetFile(req).id), { cache: true }));
  r.get('/api/assets/:id/original', (req, res) => {
    const a = assetFile(req);
    return sendFile(req, res, join(cfg.library, a.relPath), { download: a.fileName });
  });
  r.get('/api/status', (req) => {
    auth(req);
    const counts = Object.fromEntries((db.prepare('SELECT status, COUNT(*) AS n FROM jobs GROUP BY status').all() as any[]).map((x) => [x.status, x.n]));
    const lib = db.prepare('SELECT COALESCE(SUM(size), 0) AS n FROM assets').get() as any;
    let free = 0;
    try { const s = statfsSync(cfg.freePath); free = s.bavail * s.bsize; } catch {}
    return {
      queue: { waiting: counts.waiting ?? 0, running: counts.running ?? 0, done: counts.done ?? 0, failed: counts.failed ?? 0 },
      storage: { library: lib.n, cache: cacheSize(), free },
      recent: db.prepare('SELECT id, path, status, result, error, updated FROM jobs ORDER BY id DESC LIMIT 20').all(),
    };
  });

  // ponytail: walks the cache folder at most once a minute; a counter column only if this ever gets slow.
  let cached = { at: 0, size: 0 };
  function cacheSize() {
    if (Date.now() - cached.at < 60_000) return cached.size;
    const walk = (d: string): number => readdirSync(d, { withFileTypes: true })
      .reduce((n, e) => n + (e.isDirectory() ? walk(join(d, e.name)) : statSync(join(d, e.name), { throwIfNoEntry: false })?.size ?? 0), 0);
    try { cached = { at: Date.now(), size: walk(cfg.cache) }; } catch {}
    return cached.size;
  }

  // --- uploads (resumable, tus-like)
  const partPath = (id: string) => join(cfg.uploads, `${id}.part`);
  const upload = (req: Req) => {
    const user = auth(req);
    const u = db.prepare('SELECT * FROM uploads WHERE id = ? AND user_id = ?').get(req.params.id, user.id) as any;
    if (!u) throw new HttpError(404, 'Upload not found');
    return u;
  };
  const offsetOf = async (id: string) => (await stat(partPath(id)).catch(() => ({ size: 0 }))).size;
  r.post('/api/uploads', async (req) => {
    const user = auth(req), b = await body(req);
    const name = str(b.name, 255)?.replace(/[\/\\]/g, '_');
    if (!name || name.startsWith('.') || !Number.isSafeInteger(b.size) || b.size <= 0) throw new HttpError(400, 'name and size required');
    const id = newId();
    await mkdir(cfg.uploads, { recursive: true });
    const modified = typeof b.modifiedAt === 'string' && !isNaN(Date.parse(b.modifiedAt)) ? new Date(b.modifiedAt).toISOString() : null;
    db.prepare('INSERT INTO uploads(id, name, size, user_id, modified_at, created) VALUES(?,?,?,?,?,?)').run(id, name, b.size, user.id, modified, now());
    return { id, offset: 0 };
  });
  r.head('/api/uploads/:id', async (req, res) => {
    const u = upload(req);
    res.writeHead(200, { 'upload-offset': await offsetOf(u.id), 'upload-length': u.size, 'cache-control': 'no-store' }).end();
  });
  r.patch('/api/uploads/:id', async (req, res) => {
    const u = upload(req), offset = await offsetOf(u.id);
    if (Number(req.headers['upload-offset']) !== offset) throw new HttpError(409, `Offset mismatch, resume at ${offset}`);
    let written = offset;
    const out = createWriteStream(partPath(u.id), { flags: 'a' });
    await pipeline(req, async function* (src) {
      for await (const chunk of src) {
        written += chunk.length;
        if (written > u.size) throw new HttpError(413, 'More bytes than announced');
        yield chunk;
      }
    }, out).catch((e) => { if (e instanceof HttpError) throw e; }); // dropped connection: keep what arrived, client resumes
    const size = await offsetOf(u.id);
    if (size === u.size) {
      const dir = join(cfg.staging, u.id);
      await mkdir(dir, { recursive: true });
      await rename(partPath(u.id), join(dir, u.name));
      // Files without a capture date inside fall back to their modification date: keep the one from the client.
      if (u.modified_at) await utimes(join(dir, u.name), new Date(u.modified_at), new Date(u.modified_at)).catch(() => {});
      db.prepare('DELETE FROM uploads WHERE id = ?').run(u.id);
      enqueue(db, join(dir, u.name), u.user_id); // new shoots from this upload start in the uploader's Inbox
    }
    res.writeHead(204, { 'upload-offset': size }).end();
  });

  // --- shares
  r.post('/api/shares', async (req) => {
    const user = auth(req), b = await body(req);
    requireEditShoot(db, user, shootRow(db, String(b.shootId)));
    const token = randomBytes(9).toString('base64url');
    const days = Number(b.expiresDays);
    const expires = Number.isFinite(days) && days > 0 ? new Date(Date.now() + days * 864e5).toISOString() : null;
    const download = ['none', 'proxy', 'original'].includes(b.download) ? b.download : 'proxy';
    const minRating = Math.min(5, Math.max(0, Number(b.minRating) || 0));
    db.prepare('INSERT INTO shares(token, shoot_id, min_rating, expires_at, pass, download, created_by, created) VALUES(?,?,?,?,?,?,?,?)')
      .run(token, b.shootId, minRating, expires, typeof b.password === 'string' && b.password ? hashPassword(b.password) : null, download, user.id, now());
    return shareJson(db.prepare('SELECT * FROM shares WHERE token = ?').get(token));
  });
  r.get('/api/shares', (req) => {
    const scope = shootScope(auth(req));
    return (db.prepare(`SELECT sh.* FROM shares sh JOIN shoots s ON s.id = sh.shoot_id WHERE ${scope.sql} ORDER BY sh.created DESC`)
      .all(...scope.params) as any[]).map(shareJson);
  });
  r.del('/api/shares/:token', (req, res) => {
    const user = auth(req), sh = db.prepare('SELECT * FROM shares WHERE token = ?').get(req.params.token) as any;
    if (!sh) throw new HttpError(404, 'Share not found');
    if (sh.created_by !== user.id && !isAdmin(user)) requireEditShoot(db, user, shootRow(db, sh.shoot_id));
    db.prepare('DELETE FROM shares WHERE token = ?').run(sh.token);
    res.writeHead(204).end();
  });
  const shareJson = (s: any) => ({ token: s.token, url: `${cfg.publicUrl}/s/${s.token}`, shootId: s.shoot_id, minRating: s.min_rating,
    expiresAt: s.expires_at, hasPassword: !!s.pass, download: s.download, created: s.created });

  // --- DaVinci Resolve
  const selected = (req: Req) => {
    requireSeeShoot(db, auth(req), shootRow(db, req.params.id));
    const shoot = getShoot(db, req.params.id)!;
    const minRating = Math.min(5, Math.max(0, Number(req.query.get('minRating')) || 0));
    const proxy = req.query.get('media') === 'proxy';
    const assets = assetsOfShoot(db, shoot.id).filter((a) => !a.rejected && a.rating >= minRating && (!proxy || a.hasProxy));
    const relPath = (a: any) => proxy ? `${shoot.folder}/Proxies/${a.fileName.replace(/\.[^.]+$/, '')}.mp4` : a.relPath;
    return { shoot, assets, proxy, minRating, relPath };
  };
  r.get('/api/shoots/:id/manifest', async (req) => {
    const { assets, proxy, relPath } = selected(req);
    return Promise.all(assets.map(async (a) => ({ assetId: a.id, relPath: relPath(a), fileName: a.fileName,
      size: proxy ? (await stat(proxyPath(cfg, a.id))).size : a.size, // clients verify downloads against this
      sha256: proxy ? null : a.sha256, url: `/api/assets/${a.id}/${proxy ? 'proxy.mp4' : 'original'}` })));
  });
  r.get('/api/shoots/:id/fcpxml', (req, res) => {
    const { shoot, assets, minRating, relPath } = selected(req);
    const root = req.query.get('root');
    if (!root || !root.startsWith('/')) throw new HttpError(400, 'root must be the absolute folder the files were downloaded to');
    const preset = (['stacked', 'chronological', 'selects', 'percamera'].includes(req.query.get('preset') ?? '') ? req.query.get('preset') : 'stacked') as Preset;
    const xml = buildFcpxml({ name: shoot.name, root, preset, minRating, clips: assets.map((a) => ({ ...a, path: relPath(a),
      roll: a.camera.roll, camera: `${a.camera.make} ${a.camera.model}` })) });
    res.writeHead(200, { 'content-type': 'application/xml; charset=utf-8',
      'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(`${shoot.name} – ${preset}.fcpxml`)}` });
    res.end(xml);
  });

  shareRoutes(r, db, cfg);
  r.get('/', (req, res) => { res.writeHead(302, { location: '/admin' }).end(); });
  const adminPage = readFileSync(new URL('./admin.html', import.meta.url));
  r.get('/admin', (req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer',
      'content-security-policy': "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data:" });
    res.end(adminPage);
  });
  return r;
}


