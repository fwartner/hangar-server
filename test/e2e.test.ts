// End to end: real server process, real ffmpeg clips, uploads + watch folder, sync, streaming, shares, Resolve export.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

const dir = mkdtempSync(join(tmpdir(), 'hangar-e2e-'));
const port = 18000 + Math.floor(Math.random() * 1000);
const base = `http://127.0.0.1:${port}`;
let server: ChildProcess;
let token = '';

const ff = (...args: string[]) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args]);
const api = async (path: string, init: RequestInit & { json?: unknown } = {}) => {
  const headers: Record<string, string> = { ...(init.headers as any) };
  if (token) headers.authorization = `Bearer ${token}`;
  if (init.json !== undefined) { headers['content-type'] = 'application/json'; init.body = JSON.stringify(init.json); }
  return fetch(base + path, { ...init, headers });
};
const ownerPw = randomUUID(), viewerPw = randomUUID(), sharePw = randomUUID();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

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
  writeFileSync(join(dir, 'cities.txt'), '1\tHamburg\tHamburg\t\t53.55073\t9.99302\n2\tMunich\tMunich\t\t48.13743\t11.57549\n');

  server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/main.ts'], {
    env: { ...process.env, PORT: String(port), HANGAR_DATA: join(dir, 'data'), HANGAR_LIBRARY: join(dir, 'library'),
      HANGAR_CACHE: join(dir, 'cache'), HANGAR_INGEST: join(dir, 'ingest'), HANGAR_CITIES: join(dir, 'cities.txt'),
      HANGAR_INGEST_SETTLE: '0', HANGAR_PUBLIC_URL: 'https://hangar.test' },
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  for (let i = 0; i < 50; i++) { if (await fetch(`${base}/api/health`).then((r) => r.ok, () => false)) return; await sleep(100); }
  throw new Error('server did not start');
});
after(() => server?.kill());

async function upload(file: string, chunks = 1) {
  const data = readFileSync(file), name = file.split('/').pop()!;
  const { id } = await (await api('/api/uploads', { method: 'POST', json: { name, size: data.length } })).json();
  const step = Math.ceil(data.length / chunks);
  for (let off = 0; off < data.length; off += step) {
    const head = await api(`/api/uploads/${id}`, { method: 'HEAD' });
    assert.equal(Number(head.headers.get('upload-offset')), off);
    const r = await api(`/api/uploads/${id}`, { method: 'PATCH', headers: { 'upload-offset': String(off), 'content-type': 'application/offset+octet-stream' },
      body: data.subarray(off, off + step) });
    assert.equal(r.status, 204);
  }
}

async function waitForQueue(done: number) {
  for (let i = 0; i < 300; i++) {
    const s = await (await api('/api/status')).json();
    if (s.queue.done + s.queue.failed >= done && !s.queue.waiting && !s.queue.running) return s;
    await sleep(200);
  }
  throw new Error('import queue did not finish');
}

test('setup, import from upload and watch folder, sync, stream, share, export to Resolve', async () => {
  assert.equal((await (await fetch(`${base}/api/health`)).json()).needsSetup, true);
  const setup = await api('/api/setup', { method: 'POST', json: { name: 'Owner', email: 'owner@example.com', password: ownerPw, device: 'test' } });
  assert.equal(setup.status, 200);
  token = (await setup.json()).token;
  assert.equal((await api('/api/setup', { method: 'POST', json: { email: 'x@example.com', password: ownerPw } })).status, 409);

  // 1) watch folder: drone clip + its SRT sidecar
  copyFileSync(join(dir, 'DJI_0830.MP4'), join(dir, 'ingest', 'DJI_0830.MP4'));
  copyFileSync(join(dir, 'DJI_0830.SRT'), join(dir, 'ingest', 'DJI_0830.SRT'));
  // 2) resumable upload in 3 chunks, 3) single-shot upload, 4) duplicate upload
  await upload(join(dir, 'IMG_8018.MOV'), 3);
  await upload(join(dir, 'C0001.MP4'));
  await upload(join(dir, 'IMG_8018.MOV'));
  const status = await waitForQueue(4);
  assert.equal(status.queue.failed, 0, JSON.stringify(status.recent));
  assert.deepEqual(Object.keys(status.storage).sort(), ['cache', 'free', 'library']);
  assert.ok(status.recent.some((j: any) => j.result === 'duplicate'));

  const all = await (await api('/api/sync?since=0')).json();
  assert.equal(all.shoots.length, 2);
  assert.equal(all.assets.length, 3);
  const nov = all.shoots.find((s: any) => s.startAt.startsWith('2026-11-05'));
  assert.equal(nov.name, 'Hamburg');
  assert.equal(nov.assetCount, 2);
  assert.deepEqual(nov.cameras.map((c: any) => `${c.roll} ${c.make}`), ['A DJI', 'B Apple']);
  const drone = all.assets.find((a: any) => a.fileName === 'DJI_0830.MP4');
  const phone = all.assets.find((a: any) => a.fileName === 'IMG_8018.MOV');
  assert.equal(drone.camera.roll, 'A');
  assert.deepEqual(drone.gps, { lat: 53.5601, lon: 10.0102 });
  assert.equal(phone.camera.model, 'iPhone 17 Pro');
  assert.equal(phone.width, 360);
  assert.ok(drone.relPath.startsWith('2026/2026-11-05 Hamburg/DJI Drone/'), drone.relPath);
  assert.ok(existsSync(join(dir, 'library', drone.relPath)));
  assert.ok(existsSync(join(dir, 'library', drone.relPath.replace('.MP4', '.SRT'))), 'sidecar moved with clip');
  assert.ok(drone.hasPoster && drone.hasProxy);

  // streaming with Range, poster, original download
  const poster = await api(`/api/assets/${drone.id}/poster.jpg`);
  assert.equal(poster.headers.get('content-type'), 'image/jpeg');
  const part = await api(`/api/assets/${drone.id}/proxy.mp4`, { headers: { range: 'bytes=0-99' } });
  assert.equal(part.status, 206);
  assert.equal((await part.arrayBuffer()).byteLength, 100);
  const orig = await api(`/api/assets/${drone.id}/original`);
  assert.equal(Number(orig.headers.get('content-length')), drone.size);
  assert.equal((await fetch(`${base}/api/assets/${drone.id}/poster.jpg`)).status, 401);

  // edits show up as deltas
  const seq = all.seq;
  const edited = await (await api(`/api/assets/${drone.id}`, { method: 'PATCH', json: { rating: 4, markers: [{ t: 1.5, label: 'reveal' }], notes: 'opener' } })).json();
  assert.equal(edited.rating, 4);
  const delta = await (await api(`/api/sync?since=${seq}`)).json();
  assert.deepEqual(delta.assets.map((a: any) => a.id), [drone.id]);
  assert.equal(delta.shoots.length, 0);

  // live events
  const ev = await api('/api/events');
  const reader = ev.body!.getReader();
  const first = new TextDecoder().decode((await reader.read()).value);
  assert.match(first, /^data: \{"seq":\d+\}/);
  await reader.cancel();

  // viewers can read but not edit
  await api('/api/users', { method: 'POST', json: { email: 'v@example.com', password: viewerPw, role: 'viewer' } });
  const owner = token;
  token = (await (await api('/api/login', { method: 'POST', json: { email: 'v@example.com', password: viewerPw, device: 'phone' } })).json()).token;
  assert.equal((await api(`/api/assets/${drone.id}`, { method: 'PATCH', json: { rating: 1 } })).status, 403);
  assert.equal((await api('/api/sync?since=0')).status, 200);
  token = owner;

  // share links
  const share = await (await api('/api/shares', { method: 'POST', json: { shootId: nov.id, download: 'original' } })).json();
  assert.equal(share.url, `https://hangar.test/s/${share.token}`);
  const page = await (await fetch(`${base}/s/${share.token}`)).text();
  assert.match(page, /DJI_0830\.MP4/);
  assert.match(page, /IMG_8018\.MOV/);
  assert.equal((await fetch(`${base}/s/${share.token}/a/${drone.id}/original`)).status, 200);
  const locked = await (await api('/api/shares', { method: 'POST', json: { shootId: nov.id, password: sharePw, minRating: 3, download: 'none' } })).json();
  assert.equal((await fetch(`${base}/s/${locked.token}`)).status, 401);
  const unlock = await fetch(`${base}/s/${locked.token}`, { method: 'POST', redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: `password=${sharePw}` });
  const cookie = unlock.headers.get('set-cookie')!.split(';')[0];
  const opened = await (await fetch(`${base}/s/${locked.token}`, { headers: { cookie } })).text();
  assert.match(opened, /DJI_0830/);
  assert.doesNotMatch(opened, /IMG_8018/); // below the 3-star minimum
  assert.equal((await fetch(`${base}/s/${locked.token}/a/${drone.id}/original`, { headers: { cookie } })).status, 403);

  // DaVinci Resolve: manifest + FCPXML
  const manifest = await (await api(`/api/shoots/${nov.id}/manifest?media=original`)).json();
  assert.equal(manifest.length, 2);
  assert.equal(manifest[0].relPath, drone.relPath);
  const proxies = await (await api(`/api/shoots/${nov.id}/manifest?media=proxy&minRating=1`)).json();
  assert.deepEqual(proxies.map((m: any) => m.relPath), [`${nov.folder}/Proxies/DJI_0830.mp4`]);
  const xml = await (await api(`/api/shoots/${nov.id}/fcpxml?preset=stacked&root=${encodeURIComponent('/Volumes/RAID/Hangar')}`)).text();
  assert.equal(xml.match(/<asset id=/g)?.length, 2);
  assert.match(xml, /lane="1"/);
  assert.match(xml, /lane="2"/);
  assert.match(xml, /value="★★★★ opener"/);
  assert.equal((await api(`/api/shoots/${nov.id}/fcpxml?root=relative`)).status, 400);
});
