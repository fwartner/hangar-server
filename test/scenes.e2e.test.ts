// End to end for scene search: the server indexes clips' proxies with CLIP and search finds them by what they show.
// Downloads the model once (into HANGAR_MODELS, default ~/.cache/hangar-models).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { freshDatabase } from './pg.ts';

const dir = mkdtempSync(join(tmpdir(), 'hangar-scenes-'));
const port = 20000 + Math.floor(Math.random() * 1000);
const base = `http://127.0.0.1:${port}`;
const pw = randomUUID();
let server: ChildProcess, token = '';
let db: Awaited<ReturnType<typeof freshDatabase>>;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const get = async (path: string) => (await fetch(base + path, { headers: { authorization: `Bearer ${token}` } })).json();

before(async () => {
  mkdirSync(join(dir, 'ingest'), { recursive: true });
  // Two clips that differ only in what they show, a day apart (two shoots).
  for (const [name, color, day] of [['RED_0001.MP4', 'red', '01'], ['BLUE_0002.MP4', 'blue', '02']]) {
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=${color}:s=640x360:r=25:d=6`, '-c:v', 'libx264',
      '-metadata', `creation_time=2026-03-${day}T10:00:00Z`, join(dir, 'ingest', name)]);
  }
  db = await freshDatabase('hangar_scenes');
  server = spawn(process.execPath, ['dist/main.js'], {
    env: { ...process.env, DATABASE_URL: db.url, PORT: String(port), HANGAR_DATA: join(dir, 'data'), HANGAR_LIBRARY: join(dir, 'library'),
      HANGAR_CACHE: join(dir, 'cache'), HANGAR_INGEST: join(dir, 'ingest'), HANGAR_INGEST_SETTLE: '0', HANGAR_ADMIN_EMAIL: 'admin@example.com',
      HANGAR_ADMIN_PASSWORD: pw, HANGAR_SCENE_SEARCH: '1', HANGAR_MODELS: process.env.HANGAR_MODELS ?? join(homedir(), '.cache', 'hangar-models') },
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  for (let i = 0; i < 150; i++) { if (await fetch(`${base}/api/health`).then((r) => r.ok, () => false)) break; await sleep(100); }
  const r = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'admin@example.com', password: pw, device: 'test' }) });
  token = (await r.json()).token;
});
after(async () => {
  server?.kill();
  await new Promise((r) => server?.once('exit', r));
  await db?.drop();
});

test('search finds clips by what they show', async () => {
  // Imported, then indexed in the background (the first run downloads the model).
  for (let i = 0; i < 600; i++) {
    const c = new pg.Client({ connectionString: db.url });
    await c.connect();
    const n = (await c.query('SELECT count(*)::int AS n FROM asset_scenes').finally(() => c.end())).rows[0].n;
    if (n === 2) break;
    await sleep(500);
  }
  const red = await get('/api/search?q=' + encodeURIComponent('a red picture'));
  assert.equal(red.clips[0]?.fileName, 'RED_0001.MP4', JSON.stringify(red.clips.map((c: any) => c.fileName)));
  assert.ok(!red.clips.some((c: any) => c.fileName === 'BLUE_0002.MP4'), 'blue is not a match');
  assert.deepEqual(red.clips[0].moments.map((m: any) => m.kind), ['picture']);
  const blue = await get('/api/search?q=' + encodeURIComponent('a blue picture'));
  assert.equal(blue.clips[0]?.fileName, 'BLUE_0002.MP4');
  // File-name matches still come first.
  assert.equal((await get('/api/search?q=RED_0001')).clips[0]?.fileName, 'RED_0001.MP4');
});
