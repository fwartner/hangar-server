// Shared setup for the end-to-end tests: one real server process with real ffmpeg clips; the test files run in order against it.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import pg from 'pg';
import { freshDatabase } from '../pg.ts';

export const dir = mkdtempSync(join(tmpdir(), 'hangar-e2e-'));
const port = 18000 + Math.floor(Math.random() * 1000);
export const base = `http://127.0.0.1:${port}`;
let server: ChildProcess;
export let db: Awaited<ReturnType<typeof freshDatabase>>;
/** Who the next api() call signs in as; each test starts as the admin. */
export const as = { token: '', admin: '' };
export const use = (t: string) => { as.token = t; };

export const ff = (...args: string[]) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args]);
export const api = async (path: string, init: RequestInit & { json?: unknown } = {}) => {
  const headers: Record<string, string> = { ...(init.headers as any) };
  if (as.token) headers.authorization = `Bearer ${as.token}`;
  if (init.json !== undefined) { headers['content-type'] = 'application/json'; init.body = JSON.stringify(init.json); }
  return fetch(base + path, { ...init, headers });
};
export const ownerPw = randomUUID(), viewerPw = randomUUID(), sharePw = randomUUID(), newPw = randomUUID(), badPw = randomUUID();
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

before(async () => {
  // Drone clip (DJI naming + SRT telemetry), iPhone clip 62 min later nearby, and a clip from another day.
  ff('-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=25:d=3', '-f', 'lavfi', '-i', 'sine=d=3', '-shortest', '-c:v', 'libx264', '-c:a', 'aac',
    '-metadata', 'creation_time=2026-11-05T15:29:12Z', join(dir, 'DJI_0830.MP4'));
  writeFileSync(join(dir, 'DJI_0830.SRT'), '1\n00:00:00,000 --> 00:00:00,033\n[iso : 100] [latitude: 53.5601] [longitude: 10.0102] [rel_alt: 80.0]\n');
  ff('-f', 'lavfi', '-i', 'testsrc2=s=360x640:r=30:d=2', '-c:v', 'libx264', '-movflags', 'use_metadata_tags',
    '-metadata', 'com.apple.quicktime.make=Apple', '-metadata', 'com.apple.quicktime.model=iPhone 17 Pro',
    '-metadata', 'com.apple.quicktime.creationdate=2026-11-05T17:31:00+0100',
    '-metadata', 'com.apple.quicktime.location.ISO6709=+53.5626+010.0134/', join(dir, 'IMG_8018.MOV'));
  ff('-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=25:d=2', '-c:v', 'libx264', '-metadata', 'creation_time=2026-10-19T07:02:00Z', join(dir, 'C0001.MP4'));
  // A screen recording: no capture date inside the file at all.
  ff('-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=30:d=1', '-c:v', 'libx264', '-fflags', '+bitexact', '-map_metadata', '-1', join(dir, 'Recording.mp4'));
  writeFileSync(join(dir, 'cities.txt'), '1\tHamburg\tHamburg\t\t53.55073\t9.99302\n2\tMunich\tMunich\t\t48.13743\t11.57549\n');

  db = await freshDatabase('hangar_e2e');
  server = spawn(process.execPath, ['dist/main.js'], {
    env: { ...process.env, DATABASE_URL: db.url, PORT: String(port), HANGAR_DATA: join(dir, 'data'), HANGAR_LIBRARY: join(dir, 'library'), HANGAR_ARCHIVE: join(dir, 'archive'),
      HANGAR_CACHE: join(dir, 'cache'), HANGAR_INGEST: join(dir, 'ingest'), HANGAR_CITIES: join(dir, 'cities.txt'),
      HANGAR_INGEST_SETTLE: '0', HANGAR_PUBLIC_URL: 'https://hangar.test', HANGAR_SCENE_SEARCH: '0',
      HANGAR_ADMIN_EMAIL: 'admin@example.com', HANGAR_ADMIN_PASSWORD: ownerPw },
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  for (let i = 0; i < 150; i++) { if (await fetch(`${base}/api/health`).then((r) => r.ok, () => false)) return; await sleep(100); }
  throw new Error('server did not start');
});
after(async () => {
  server?.kill();
  await new Promise((r) => server?.once('exit', r));
  await db?.drop();
});

export async function upload(file: string, chunks = 1, modifiedAt?: string) {
  const data = readFileSync(file), name = file.split('/').pop()!;
  const { id } = await (await api('/api/uploads', { method: 'POST', json: { name, size: data.length, modifiedAt } })).json();
  const step = Math.ceil(data.length / chunks);
  for (let off = 0; off < data.length; off += step) {
    const head = await api(`/api/uploads/${id}`, { method: 'HEAD' });
    assert.equal(Number(head.headers.get('upload-offset')), off);
    const r = await api(`/api/uploads/${id}`, { method: 'PATCH', headers: { 'upload-offset': String(off), 'content-type': 'application/offset+octet-stream' },
      body: data.subarray(off, off + step) });
    assert.equal(r.status, 204);
  }
}

export async function waitForQueue(done: number) {
  for (let i = 0; i < 300; i++) {
    const s = await (await api('/api/status')).json();
    if (s.queue.done + s.queue.failed >= done && !s.queue.waiting && !s.queue.running) return s;
    await sleep(200);
  }
  throw new Error('import queue did not finish');
}

export const login = async (email: string, password: string) => {
  const r = await api('/api/login', { method: 'POST', json: { email, password, device: 'test' } });
  assert.equal(r.status, 200, `login ${email}`);
  return (await r.json()) as { token: string; user: any };
};
export const freelancerPw = randomUUID();
