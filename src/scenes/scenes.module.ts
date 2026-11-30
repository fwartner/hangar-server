import { Injectable, Module, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import { execFile } from 'node:child_process';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { config } from '../config';
import { posterPath, proxyPath } from '../import/files';
import { DbService } from '../prisma/db.service';
import { SettingsService } from '../settings/settings.service';

const run = promisify(execFile);
/** Changing the model re-indexes every clip (rows with another model count as missing). */
export const MODEL = 'Xenova/clip-vit-base-patch32';
const DIM = 512, MAX_FRAMES = 60, MIN_STEP = 5;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const unit = (v: ArrayLike<number>) => {
  let s = 0;
  for (let i = 0; i < v.length; i++) s += v[i] * v[i];
  const n = Math.sqrt(s) || 1;
  return Float32Array.from(v, (x) => x / n);
};

/** Seconds between frames: every 5 s, spread wider on long clips so there are at most 60 frames. */
export const frameStep = (duration: number | null) => Math.max(MIN_STEP, (duration ?? 0) / MAX_FRAMES);

/**
 * The best frame of each clip for a text vector, keeping clips close to the best match overall.
 * CLIP scores are only comparable relative to each other, so a fixed cut would be either too strict or too loose.
 */
// ponytail: floor + relative cut tuned on 7 real clips (drone, sunset, people, test pattern); revisit with real-library feedback.
export function bestFrames(text: Float32Array, rows: { assetId: string; times: number[]; vectors: Uint8Array }[], floor = 0.24, margin = 0.02) {
  const hits = rows.flatMap((r) => {
    const v = new Float32Array(r.vectors.buffer.slice(r.vectors.byteOffset, r.vectors.byteOffset + r.vectors.byteLength));
    let best = -1, at = 0;
    for (let f = 0; f < r.times.length; f++) {
      let s = 0;
      for (let i = 0; i < DIM; i++) s += v[f * DIM + i] * text[i];
      if (s > best) { best = s; at = r.times[f]; }
    }
    return r.times.length ? [{ assetId: r.assetId, t: at, score: best }] : [];
  });
  const top = Math.max(-1, ...hits.map((h) => h.score));
  return hits.filter((h) => h.score >= floor && h.score >= top - margin).sort((a, b) => b.score - a.score);
}

type Clip = (frames: string[]) => Promise<Float32Array[]>;

/**
 * Scene search: a CLIP model on this server looks at frames of every clip's proxy (or a photo's poster) in the
 * background, and turns search words into the same kind of vector. Off with the import.sceneSearch setting.
 */
@Injectable()
export class ScenesService implements OnApplicationBootstrap, OnModuleDestroy {
  private stop = new AbortController();
  private models?: Promise<{ images: Clip; text: (q: string) => Promise<Float32Array> }>;

  constructor(private readonly db: DbService, private readonly settings: SettingsService) {}

  onApplicationBootstrap() { void this.loop(); }
  onModuleDestroy() { this.stop.abort(); }

  /** Loaded on first use (a few seconds); the Docker image ships the model, elsewhere it downloads once. */
  private load() {
    return (this.models ??= (async () => {
      const { t, parts: [processor, tokenizer, vision, text] } = await clip();
      return {
        images: async (files: string[]) => {
          const out: Float32Array[] = [];
          for (let i = 0; i < files.length; i += 8) {
            const imgs = await Promise.all(files.slice(i, i + 8).map((f) => t.RawImage.read(f)));
            const { image_embeds } = await vision(await processor(imgs));
            for (let j = 0; j < imgs.length; j++) out.push(unit(image_embeds.data.slice(j * DIM, (j + 1) * DIM)));
          }
          return out;
        },
        text: async (q: string) => unit((await text(tokenizer([q], { padding: true, truncation: true }))).text_embeds.data),
      };
    })());
  }

  private async loop() {
    while (!this.stop.signal.aborted) {
      const did = this.settings.get('import.sceneSearch') && await this.indexNext().catch((e) => { console.error('scene index', e); return false; });
      if (!did) await sleep(10_000);
    }
  }

  /** Indexes the newest clip without scenes from this model. False when there is nothing to do. */
  async indexNext() {
    const a = await this.db.asset.findFirst({
      where: { OR: [{ hasProxy: true }, { kind: 'photo', hasPoster: true }], AND: [{ OR: [{ scenes: null }, { scenes: { model: { not: MODEL } } }] }] },
      orderBy: { capturedAt: 'desc' }, select: { id: true, kind: true, hasProxy: true, duration: true },
    });
    if (!a) return false;
    const models = await this.load(); // a model that fails to load throws here, before any clip is marked done
    const dir = await mkdtemp(join(tmpdir(), 'hangar-scenes-'));
    try {
      const step = frameStep(a.duration);
      // A clip whose frames can't be read gets an empty row, so it does not block the queue.
      const vectors = await (async () => {
        if (a.hasProxy) {
          await run('ffmpeg', ['-v', 'error', '-i', proxyPath(config, a.id), '-vf', `fps=1/${step},scale=224:224:force_original_aspect_ratio=increase`,
            '-frames:v', String(MAX_FRAMES), '-q:v', '3', join(dir, '%03d.jpg')]);
        }
        const files = a.hasProxy ? (await readdir(dir)).sort().map((f) => join(dir, f)) : [posterPath(config, a.id)];
        return files.length ? models.images(files) : [];
      })().catch((e) => { console.error('scene frames', a.id, e?.message ?? e); return []; });
      const data = { model: MODEL, times: vectors.map((_, i) => Math.round(i * step * 10) / 10),
        vectors: Buffer.concat(vectors.map((v) => Buffer.from(v.buffer, v.byteOffset, v.byteLength))) };
      await this.db.assetScenes.upsert({ where: { assetId: a.id }, create: { assetId: a.id, ...data }, update: data });
      return true;
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  /** Clips whose picture matches the words, best first, with the time of the best frame. Empty when nothing is indexed. */
  async search(q: string, assetIds?: string[]) {
    if (!q.trim()) return [];
    // ponytail: every vector is read and scored per search (~10 MB per 1,000 clips); move to pgvector past ~50k clips.
    const rows = await this.db.assetScenes.findMany({ where: { model: MODEL, ...(assetIds ? { assetId: { in: assetIds } } : {}) },
      select: { assetId: true, times: true, vectors: true } });
    if (!rows.length) return [];
    return bestFrames(await (await this.load()).text(q), rows);
  }
}

@Module({ providers: [ScenesService], exports: [ScenesService] })
export class ScenesModule {}

async function clip() {
  const t = await import('@huggingface/transformers');
  if (process.env.HANGAR_MODELS) t.env.cacheDir = process.env.HANGAR_MODELS;
  const parts = await Promise.all([t.AutoProcessor.from_pretrained(MODEL), t.AutoTokenizer.from_pretrained(MODEL),
    t.CLIPVisionModelWithProjection.from_pretrained(MODEL, { dtype: 'q8' }), t.CLIPTextModelWithProjection.from_pretrained(MODEL, { dtype: 'q8' })] as const);
  return { t, parts };
}

/** Downloads the model into HANGAR_MODELS (the Docker build runs this). */
export const prefetch = () => clip().then(() => undefined);
