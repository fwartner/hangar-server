import { Injectable, Module, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { execFile } from 'node:child_process';
import { copyFile, mkdir, readdir, rmdir, stat, unlink } from 'node:fs/promises';
import { basename, dirname, extname, join, relative } from 'node:path';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import { type Config, config } from '../config';
import { Events } from '../events';
import { touchShoot } from '../library/serialize';
import { DbService, nextSeq } from '../prisma/db.service';
import { cameraFolder, defaultShootName, findShoot, placeFor, shootFolder } from './organize';
import { type Meta, PHOTO_EXT, VIDEO_EXT, probeFile } from './probe';
import { moveFile, posterPath, proxyPath, sha256, sidecarsOf, uniquePath } from './files';

const run = promisify(execFile);
const isMedia = (p: string) => VIDEO_EXT.has(extname(p).toLowerCase()) || PHOTO_EXT.has(extname(p).toLowerCase());

export async function transcodeProxy(cfg: Config, src: string, dst: string) {
  const h = cfg.proxyHeight; // long side scaled to h*16/9, short side to h, never upscaled
  const scale = `scale='if(gte(iw,ih),min(${Math.round(h * 16 / 9)},iw),-2)':'if(gte(iw,ih),-2,min(${Math.round(h * 16 / 9)},ih))'`;
  return run('ffmpeg', ['-v', 'error', '-y', '-i', src, '-map', '0:v:0', '-map', '0:a:0?', '-vf', `${scale},format=yuv420p`,
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', dst],
  { maxBuffer: 1 << 24 }).then(() => true, () => false);
}

/** Import queue (Postgres `jobs`), the /ingest watch folder and the import of one file. */
@Injectable()
export class ImportService implements OnApplicationBootstrap, OnModuleDestroy {
  private stop = new AbortController();
  private wakeUp: (() => void) | null = null;
  private scan?: NodeJS.Timeout;
  private seen = new Map<string, string>();

  constructor(private readonly db: DbService, private readonly events: EventEmitter2) {}

  async onApplicationBootstrap() {
    for (const d of [config.library, config.cache, config.ingest, config.uploads, config.staging]) await mkdir(d, { recursive: true });
    // ponytail: one server process; with several, mark jobs with an owner instead of resetting all running ones.
    await this.db.job.updateMany({ where: { status: 'running' }, data: { status: 'waiting' } });
    void this.worker();
    this.scan = setInterval(() => this.scanIngest().catch((e) => console.error('ingest scan', e)), 5000);
  }

  onModuleDestroy() { this.stop.abort(); this.wake(); clearInterval(this.scan); }

  private wake() { this.wakeUp?.(); this.wakeUp = null; }

  async enqueue(path: string, userId: string | null = null) {
    await this.db.job.create({ data: { path, userId } });
    this.wake();
  }

  /** One job at a time: ffmpeg already uses every core. SKIP LOCKED keeps a second worker off the same job. */
  private async worker() {
    while (!this.stop.signal.aborted) {
      const [job] = await this.db.$queryRaw<{ id: number; path: string; user_id: string | null }[]>`
        UPDATE jobs SET status = 'running', updated_at = now() WHERE id = (
          SELECT id FROM jobs WHERE status = 'waiting' ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED)
        RETURNING id, path, user_id`.catch((e) => { console.error('job queue', e?.code ?? e); return []; });
      if (!job) { await new Promise<void>((r) => { this.wakeUp = r; setTimeout(r, 2000); }); continue; }
      try {
        const result = await this.importFile(job.path, job.user_id);
        await this.db.job.update({ where: { id: job.id }, data: { status: 'done', result } });
        await rmdir(dirname(job.path)).catch(() => {}); // staging dir, only if empty
      } catch (e: any) {
        console.error('import failed', job.path, e);
        await this.db.job.update({ where: { id: job.id }, data: { status: 'failed', error: String(e?.message ?? e) } }).catch(() => {});
      }
      await this.db.tx(nextSeq).catch(() => {}); // status changed: clients refresh /api/status on the event
    }
  }

  /** Import one staged file: dedupe, probe, place into a shoot, file it in the library, make poster + proxy. */
  async importFile(path: string, userId: string | null = null): Promise<string> {
    const hash = await sha256(path);
    const sidecars = await sidecarsOf(path);
    if (await this.db.asset.findUnique({ where: { sha256: hash } })) {
      for (const f of [path, ...sidecars]) await unlink(f).catch(() => {});
      return 'duplicate';
    }
    const meta = await probeFile(path, sidecars);
    const shoot = await this.placeInShoot(meta, userId);
    const target = await uniquePath(join(config.library, shoot.folder, cameraFolder(meta.make, meta.model), basename(path)));
    await moveFile(path, target);
    for (const s of sidecars) await moveFile(s, join(dirname(target), basename(s))).catch(() => {});

    const size = BigInt((await stat(target)).size);
    const asset = await this.db.tx(async (tx) => {
      const a = await tx.asset.create({ data: { shootId: shoot.id, kind: meta.kind, fileName: basename(target), relPath: relative(config.library, target),
        size, sha256: hash, make: meta.make, model: meta.model, capturedAt: new Date(meta.capturedAt), duration: meta.duration,
        width: meta.width, height: meta.height, fps: meta.fps, codec: meta.codec, bitDepth: meta.bitDepth, colorProfile: meta.colorProfile,
        lat: meta.gps?.lat ?? null, lon: meta.gps?.lon ?? null, seq: await nextSeq(tx) } });
      await touchShoot(tx, shoot.id);
      return a;
    });

    await this.makeDerivatives(asset.id, target, meta, sidecars.map((s) => join(dirname(target), basename(s))));
    this.events.emit(Events.uploadImported, { assetId: asset.id, shootId: shoot.id, userId });
    return asset.id;
  }

  private async placeInShoot(meta: Meta, userId: string | null) {
    return this.db.tx(async (tx) => {
      const shoots = (await tx.shoot.findMany({ select: { id: true, startAt: true, endAt: true, lat: true, lon: true, folder: true } }))
        .map((s) => ({ ...s, startAt: s.startAt.toISOString(), endAt: s.endAt.toISOString() }));
      const hit = findShoot(shoots, meta.capturedAt, meta.gps, config.shootGapHours, config.shootGapKm);
      const at = new Date(meta.capturedAt);
      if (hit) {
        const s = shoots.find((x) => x.id === hit.id)!;
        await tx.shoot.update({ where: { id: hit.id }, data: {
          startAt: meta.capturedAt < hit.startAt ? at : undefined, endAt: meta.capturedAt > hit.endAt ? at : undefined,
          lat: s.lat ?? meta.gps?.lat ?? null, lon: s.lon ?? meta.gps?.lon ?? null } });
        return { id: hit.id, folder: s.folder };
      }
      const place = placeFor(meta.gps, config.cities), name = defaultShootName(place, meta.capturedAt);
      return tx.shoot.create({ data: { name, place, startAt: at, endAt: at, lat: meta.gps?.lat ?? null, lon: meta.gps?.lon ?? null,
        folder: shootFolder(meta.capturedAt, name), createdById: userId, seq: await nextSeq(tx) }, select: { id: true, folder: true } });
    });
  }

  private async makeDerivatives(id: string, file: string, meta: Meta, sidecars: string[]) {
    await mkdir(join(config.cache, id), { recursive: true });
    const at = meta.duration ? Math.min(meta.duration * 0.3, 10).toFixed(2) : '0';
    const poster = await run('ffmpeg', ['-v', 'error', '-y', ...(meta.kind === 'video' ? ['-ss', at] : []), '-i', file,
      '-frames:v', '1', '-vf', 'scale=640:-2', '-q:v', '4', posterPath(config, id)]).then(() => true, () => false);
    let proxy = false;
    if (meta.kind === 'video') {
      const lrf = sidecars.find((s) => /\.(lrf|lrv)$/i.test(s));
      // DJI .LRF / GoPro .LRV are already small H.264 copies: reuse instead of transcoding.
      proxy = lrf ? await copyFile(lrf, proxyPath(config, id)).then(() => true, () => false) : await transcodeProxy(config, file, proxyPath(config, id));
    }
    await this.db.tx(async (tx) => tx.asset.update({ where: { id }, data: { hasPoster: poster, hasProxy: proxy, seq: await nextSeq(tx) } }));
  }

  /** Poll /ingest; once a media file stopped changing, move it (with sidecars) to staging and queue it. */
  async scanIngest() {
    const files = await walk(config.ingest);
    const cutoff = Date.now() - config.ingestSettle * 1000;
    for (const f of files.filter(isMedia)) {
      const s = await stat(f).catch(() => null);
      if (!s) continue;
      const sig = `${s.size}:${s.mtimeMs}`;
      if (this.seen.get(f) !== sig || s.mtimeMs > cutoff) { this.seen.set(f, sig); continue; }
      this.seen.delete(f);
      const dir = join(config.staging, randomUUID());
      for (const side of await sidecarsOf(f)) await moveFile(side, join(dir, basename(side)));
      await moveFile(f, join(dir, basename(f)));
      await this.enqueue(join(dir, basename(f)));
    }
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

@Module({ providers: [ImportService], exports: [ImportService] })
export class ImportModule {}
