import { createHash } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import { copyFile, mkdir, readdir, rename, unlink } from 'node:fs/promises';
import { basename, dirname, extname, join } from 'node:path';
import type { Config } from '../config';
import { SIDECAR_EXT } from './probe';

export const posterPath = (cfg: Config, id: string) => join(cfg.cache, id, 'poster.jpg');
export const proxyPath = (cfg: Config, id: string) => join(cfg.cache, id, 'proxy.mp4');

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
