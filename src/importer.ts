import { createHash } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import { mkdir, readdir, rename, copyFile, unlink, stat, rmdir } from 'node:fs/promises';
import { join, dirname, basename, extname, relative } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { type Db, newId, now, nextSeq, touchShoot } from './db.ts';
import { probeFile, VIDEO_EXT, PHOTO_EXT, SIDECAR_EXT, type Meta } from './probe.ts';
import { findShoot, placeFor, defaultShootName, shootFolder, cameraFolder, type ShootLite } from './organize.ts';
import type { Config } from './config.ts';

const run = promisify(execFile);
const isMedia = (p: string) => VIDEO_EXT.has(extname(p).toLowerCase()) || PHOTO_EXT.has(extname(p).toLowerCase());

export function enqueue(db: Db, path: string, userId: string | null = null) {
  db.prepare('INSERT INTO jobs(path, user_id, created, updated) VALUES(?, ?, ?, ?)').run(path, userId, now(), now());
  wake();
}

export async function sha256(path: string) {
  const h = createHash('sha256');
  for await (const chunk of createReadStream(path)) h.update(chunk);
  return h.digest('hex');
}

export async function moveFile(src: string, dst: string) {
  await mkdir(dirname(dst), { recursive: true });
  try { await rename(src, dst); } catch (e: any) {
    if (e.code !== 'EXDEV') throw e;
    await copyFile(src, dst); await unlink(src);
  }
}

/** Sidecars of a clip in the same folder: same stem (DJI .SRT/.LRF, GoPro .THM) or Sony "C0001M01.XML". */
export async function sidecarsOf(path: string) {
  const dir = dirname(path), stem = basename(path, extname(path)).toLowerCase();
  const names = await readdir(dir).catch(() => [] as string[]);
  return names.filter((n) => {
    const s = basename(n, extname(n)).toLowerCase();
    return SIDECAR_EXT.has(extname(n).toLowerCase()) && (s === stem || s === `${stem}m01`);
  }).map((n) => join(dir, n));
}

export async function uniquePath(base: string) {
  if (!existsSync(base)) return base;
  const ext = extname(base), stem = base.slice(0, -ext.length);
  for (let i = 2; ; i++) if (!existsSync(`${stem}_${i}${ext}`)) return `${stem}_${i}${ext}`;
}

/** Import one staged file: dedupe, probe, place into a shoot, file it in the library, make poster + proxy. */
export async function importFile(db: Db, cfg: Config, path: string, userId: string | null = null): Promise<string> {
  const hash = await sha256(path);
  const sidecars = await sidecarsOf(path);
  if (db.prepare('SELECT 1 FROM assets WHERE sha256 = ?').get(hash)) {
    for (const f of [path, ...sidecars]) await unlink(f).catch(() => {});
    return 'duplicate';
  }
  const meta = await probeFile(path, sidecars);
  const shootId = placeInShoot(db, cfg, meta, userId);
  const shoot = db.prepare('SELECT folder FROM shoots WHERE id = ?').get(shootId) as { folder: string };
  const target = await uniquePath(join(cfg.library, shoot.folder, cameraFolder(meta.make, meta.model), basename(path)));
  await moveFile(path, target);
  for (const s of sidecars) await moveFile(s, join(dirname(target), basename(s))).catch(() => {});

  const id = newId(), size = (await stat(target)).size;
  db.prepare(`INSERT INTO assets(id, shoot_id, kind, file_name, rel_path, size, sha256, make, model, captured_at, duration,
      width, height, fps, codec, bit_depth, color_profile, lat, lon, seq) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(id, shootId, meta.kind, basename(target), relative(cfg.library, target), size, hash, meta.make, meta.model,
      meta.capturedAt, meta.duration, meta.width, meta.height, meta.fps, meta.codec, meta.bitDepth, meta.colorProfile,
      meta.gps?.lat ?? null, meta.gps?.lon ?? null, nextSeq(db));
  touchShoot(db, shootId);

  await makeDerivatives(db, cfg, id, target, meta, sidecars.map((s) => join(dirname(target), basename(s))));
  return id;
}

function placeInShoot(db: Db, cfg: Config, meta: Meta, userId: string | null): string {
  const shoots = (db.prepare('SELECT id, start_at AS startAt, end_at AS endAt, lat, lon FROM shoots').all() as ShootLite[]);
  const hit = findShoot(shoots, meta.capturedAt, meta.gps, cfg.shootGapHours, cfg.shootGapKm);
  if (hit) {
    const start = meta.capturedAt < hit.startAt ? meta.capturedAt : hit.startAt;
    const end = meta.capturedAt > hit.endAt ? meta.capturedAt : hit.endAt;
    db.prepare('UPDATE shoots SET start_at = ?, end_at = ?, lat = COALESCE(lat, ?), lon = COALESCE(lon, ?) WHERE id = ?')
      .run(start, end, meta.gps?.lat ?? null, meta.gps?.lon ?? null, hit.id);
    return hit.id;
  }
  const place = placeFor(meta.gps, cfg.cities), name = defaultShootName(place, meta.capturedAt), id = newId();
  db.prepare('INSERT INTO shoots(id, name, place, start_at, end_at, lat, lon, folder, created_by, seq) VALUES(?,?,?,?,?,?,?,?,?,?)')
    .run(id, name, place, meta.capturedAt, meta.capturedAt, meta.gps?.lat ?? null, meta.gps?.lon ?? null,
      shootFolder(meta.capturedAt, name), userId, nextSeq(db));
  return id;
}

export const posterPath = (cfg: Config, id: string) => join(cfg.cache, id, 'poster.jpg');
export const proxyPath = (cfg: Config, id: string) => join(cfg.cache, id, 'proxy.mp4');

async function makeDerivatives(db: Db, cfg: Config, id: string, file: string, meta: Meta, sidecars: string[]) {
  await mkdir(join(cfg.cache, id), { recursive: true });
  const at = meta.duration ? Math.min(meta.duration * 0.3, 10).toFixed(2) : '0';
  const poster = await run('ffmpeg', ['-v', 'error', '-y', ...(meta.kind === 'video' ? ['-ss', at] : []), '-i', file,
    '-frames:v', '1', '-vf', 'scale=640:-2', '-q:v', '4', posterPath(cfg, id)]).then(() => 1, () => 0);
  let proxy = 0;
  if (meta.kind === 'video') {
    const lrf = sidecars.find((s) => /\.(lrf|lrv)$/i.test(s));
    // DJI .LRF / GoPro .LRV are already small H.264 copies: reuse instead of transcoding.
    proxy = lrf ? await copyFile(lrf, proxyPath(cfg, id)).then(() => 1, () => 0) : await transcodeProxy(cfg, file, proxyPath(cfg, id));
  }
  db.prepare('UPDATE assets SET has_poster = ?, has_proxy = ?, seq = ? WHERE id = ?').run(poster, proxy, nextSeq(db), id);
}

export async function transcodeProxy(cfg: Config, src: string, dst: string) {
  const h = cfg.proxyHeight; // long side scaled to h*16/9, short side to h, never upscaled
  const scale = `scale='if(gte(iw,ih),min(${Math.round(h * 16 / 9)},iw),-2)':'if(gte(iw,ih),-2,min(${Math.round(h * 16 / 9)},ih))'`;
  return run('ffmpeg', ['-v', 'error', '-y', '-i', src, '-map', '0:v:0', '-map', '0:a:0?', '-vf', `${scale},format=yuv420p`,
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', dst],
  { maxBuffer: 1 << 24 }).then(() => 1, () => 0);
}

let wakeUp: (() => void) | null = null;
const wake = () => { wakeUp?.(); wakeUp = null; };

/** One job at a time: ffmpeg already uses every core. */
export async function worker(db: Db, cfg: Config, signal: AbortSignal) {
  db.prepare(`UPDATE jobs SET status = 'waiting' WHERE status = 'running'`).run();
  while (!signal.aborted) {
    const job = db.prepare(`SELECT id, path, user_id FROM jobs WHERE status = 'waiting' ORDER BY id LIMIT 1`).get() as { id: number; path: string; user_id: string | null } | undefined;
    if (!job) { await new Promise<void>((r) => { wakeUp = r; setTimeout(r, 2000); }); continue; }
    db.prepare(`UPDATE jobs SET status = 'running', updated = ? WHERE id = ?`).run(now(), job.id);
    try {
      const result = await importFile(db, cfg, job.path, job.user_id);
      db.prepare(`UPDATE jobs SET status = 'done', result = ?, updated = ? WHERE id = ?`).run(result, now(), job.id);
      await rmdir(dirname(job.path)).catch(() => {}); // staging dir, only if empty
    } catch (e: any) {
      console.error('import failed', job.path, e);
      db.prepare(`UPDATE jobs SET status = 'failed', error = ?, updated = ? WHERE id = ?`).run(String(e?.message ?? e), now(), job.id);
    }
    nextSeq(db); // status changed: clients refresh /api/status on the event
  }
}

const seen = new Map<string, string>();

/** Poll /ingest; once a media file stopped changing, move it (with sidecars) to staging and queue it. */
export async function scanIngest(db: Db, cfg: Config) {
  const files = await walk(cfg.ingest);
  const cutoff = Date.now() - cfg.ingestSettle * 1000;
  for (const f of files.filter(isMedia)) {
    const s = await stat(f).catch(() => null);
    if (!s) continue;
    const sig = `${s.size}:${s.mtimeMs}`;
    if (seen.get(f) !== sig || s.mtimeMs > cutoff) { seen.set(f, sig); continue; }
    seen.delete(f);
    const dir = join(cfg.staging, newId());
    for (const side of await sidecarsOf(f)) await moveFile(side, join(dir, basename(side)));
    await moveFile(f, join(dir, basename(f)));
    enqueue(db, join(dir, basename(f)));
  }
}

async function walk(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  const out: string[] = [];
  for (const e of entries) {
    if (e.name.startsWith('.')) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...await walk(p)); else out.push(p);
  }
  return out;
}
