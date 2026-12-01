// End to end: real server process, real ffmpeg clips, uploads + watch folder, sync, streaming, shares, Resolve export.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import pg from 'pg';
import { freshDatabase } from './pg.ts';

const dir = mkdtempSync(join(tmpdir(), 'hangar-e2e-'));
const port = 18000 + Math.floor(Math.random() * 1000);
const base = `http://127.0.0.1:${port}`;
let server: ChildProcess;
let db: Awaited<ReturnType<typeof freshDatabase>>;
let token = '';

const ff = (...args: string[]) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args]);
const api = async (path: string, init: RequestInit & { json?: unknown } = {}) => {
  const headers: Record<string, string> = { ...(init.headers as any) };
  if (token) headers.authorization = `Bearer ${token}`;
  if (init.json !== undefined) { headers['content-type'] = 'application/json'; init.body = JSON.stringify(init.json); }
  return fetch(base + path, { ...init, headers });
};
const ownerPw = randomUUID(), viewerPw = randomUUID(), sharePw = randomUUID(), newPw = randomUUID(), badPw = randomUUID();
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

async function upload(file: string, chunks = 1, modifiedAt?: string) {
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

async function waitForQueue(done: number) {
  for (let i = 0; i < 300; i++) {
    const s = await (await api('/api/status')).json();
    if (s.queue.done + s.queue.failed >= done && !s.queue.waiting && !s.queue.running) return s;
    await sleep(200);
  }
  throw new Error('import queue did not finish');
}

const login = async (email: string, password: string) => {
  const r = await api('/api/login', { method: 'POST', json: { email, password, device: 'test' } });
  assert.equal(r.status, 200, `login ${email}`);
  return (await r.json()) as { token: string; user: any };
};
let admin = '';
const freelancerPw = randomUUID();

test('admin from env, import from upload and watch folder, sync, stream, share, export to Resolve', async () => {
  assert.equal((await (await fetch(`${base}/api/health`)).json()).needsSetup, true); // fresh install: setup wizard pending
  const signedIn = await login('admin@example.com', ownerPw);
  assert.equal(signedIn.user.role, 'admin');
  assert.equal(signedIn.user.mustChangePassword, false);
  token = admin = signedIn.token;
  assert.equal((await fetch(`${base}/api/setup`, { method: 'POST', body: '{}' })).status, 401); // setup is for signed-in admins only

  // 1) watch folder: drone clip + its SRT sidecar
  copyFileSync(join(dir, 'DJI_0830.MP4'), join(dir, 'ingest', 'DJI_0830.MP4'));
  copyFileSync(join(dir, 'DJI_0830.SRT'), join(dir, 'ingest', 'DJI_0830.SRT'));
  // 2) resumable upload in 3 chunks, 3) single-shot upload, 4) duplicate upload
  await upload(join(dir, 'IMG_8018.MOV'), 3);
  await upload(join(dir, 'C0001.MP4'));
  await upload(join(dir, 'Recording.mp4'), 1, '2026-07-02T00:26:28Z');
  await upload(join(dir, 'IMG_8018.MOV'));
  const status = await waitForQueue(5);
  assert.equal(status.queue.failed, 0, JSON.stringify(status.recent));
  assert.deepEqual(Object.keys(status.storage).sort(), ['cache', 'free', 'library']);
  assert.ok(status.recent.some((j: any) => j.result === 'duplicate'));

  const all = await (await api('/api/sync?since=0')).json();
  assert.equal(all.shoots.length, 3);
  assert.equal(all.assets.length, 4);
  // no date inside the file: the client's modification date is used, not the upload time
  assert.equal(all.assets.find((a: any) => a.fileName === 'Recording.mp4').capturedAt, '2026-07-02T00:26:28.000Z');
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

test('split clips into a new shoot and merge shoots back; files stay put', async () => {
  token = admin;
  let all = await (await api('/api/sync?since=0')).json();
  const nov = all.shoots.find((s: any) => s.startAt.startsWith('2026-11-05'));
  const oct = all.shoots.find((s: any) => s.startAt.startsWith('2026-10-19'));
  const phone = all.assets.find((a: any) => a.fileName === 'IMG_8018.MOV');
  const drone = all.assets.find((a: any) => a.fileName === 'DJI_0830.MP4');
  const json = (path: string, body: unknown) => api(path, { method: 'POST', json: body });

  assert.equal((await json(`/api/shoots/${nov.id}/split`, { assetIds: [phone.id, drone.id] })).status, 400, 'a shoot keeps one clip');
  assert.equal((await json(`/api/shoots/${oct.id}/split`, { assetIds: [phone.id] })).status, 400, 'clips of another shoot');
  assert.equal((await json(`/api/shoots/${nov.id}/merge`, { from: [nov.id] })).status, 400);
  assert.equal((await json(`/api/shoots/${nov.id}/merge`, { from: ['nope'] })).status, 404);

  const before = all.seq;
  const r = await json(`/api/shoots/${nov.id}/split`, { assetIds: [phone.id], name: 'Golden hour' });
  assert.equal(r.status, 201);
  const split = await r.json();
  assert.equal(split.name, 'Golden hour');
  assert.equal(split.assetCount, 1);
  assert.equal(split.startAt, phone.capturedAt);
  assert.equal(split.folder, nov.folder);
  const delta = await (await api(`/api/sync?since=${before}`)).json();
  assert.equal(delta.shoots.find((s: any) => s.id === nov.id).assetCount, 1);
  assert.equal(delta.shoots.find((s: any) => s.id === nov.id).endAt, drone.capturedAt, 'time range shrinks to what is left');
  assert.equal(delta.assets.find((a: any) => a.id === phone.id).shootId, split.id);

  const m = await json(`/api/shoots/${nov.id}/merge`, { from: [split.id] });
  assert.equal(m.status, 200);
  const merged = await m.json();
  assert.equal(merged.assetCount, 2);
  assert.equal(merged.endAt, phone.capturedAt);
  all = await (await api(`/api/sync?since=${delta.seq}`)).json();
  assert.ok(all.deleted.some((d: any) => d.entity === 'shoot' && d.id === split.id), 'apps drop the merged shoot');
  assert.equal(all.assets.find((a: any) => a.id === phone.id).shootId, nov.id);
  assert.ok(existsSync(join(dir, 'library', phone.relPath)), 'the file never moved');
});

test('renaming a shoot moves its files and sidecars into a matching folder', async () => {
  token = admin;
  const all = await (await api('/api/sync?since=0')).json();
  const nov = all.shoots.find((s: any) => s.startAt.startsWith('2026-11-05'));
  const phone = all.assets.find((a: any) => a.fileName === 'IMG_8018.MOV');
  const drone = all.assets.find((a: any) => a.fileName === 'DJI_0830.MP4');
  const lib = (rel: string) => join(dir, 'library', rel);
  const rename = async (id: string, name: string) => (await api(`/api/shoots/${id}`, { method: 'PATCH', json: { name } })).json();
  const clip = async (id: string) => (await (await api('/api/sync?since=0')).json()).assets.find((a: any) => a.id === id);

  // a split-off shoot shares the folder; renaming it moves only its own clips
  const split = await (await api(`/api/shoots/${nov.id}/split`, { method: 'POST', json: { assetIds: [phone.id] } })).json();
  const renamed = await rename(split.id, 'Golden hour');
  assert.equal(renamed.folder, '2026/2026-11-05 Golden hour');
  const moved = await clip(phone.id);
  assert.equal(moved.relPath, '2026/2026-11-05 Golden hour/Apple iPhone 17 Pro/IMG_8018.MOV');
  assert.ok(existsSync(lib(moved.relPath)) && !existsSync(lib(phone.relPath)));
  assert.ok(!existsSync(join(lib(phone.relPath), '..')), 'the empty camera folder is gone');
  assert.equal((await clip(drone.id)).relPath, drone.relPath, 'clips of the other shoot stay');
  assert.equal((await api(`/api/assets/${phone.id}/original`)).status, 200);

  // merged back and renamed: every clip, merged-in ones too, ends up in the new folder with its sidecars
  await api(`/api/shoots/${nov.id}/merge`, { method: 'POST', json: { from: [split.id] } });
  assert.equal((await rename(nov.id, 'Alster')).folder, '2026/2026-11-05 Alster');
  const [d, p] = [await clip(drone.id), await clip(phone.id)];
  assert.ok(d.relPath.startsWith('2026/2026-11-05 Alster/') && p.relPath.startsWith('2026/2026-11-05 Alster/'));
  assert.ok(existsSync(lib(d.relPath)) && existsSync(lib(d.relPath.replace('.MP4', '.SRT'))), 'sidecar moved along');
  assert.ok(!existsSync(join(dir, 'library', '2026/2026-11-05 Hamburg')) && !existsSync(join(dir, 'library', '2026/2026-11-05 Golden hour')));

  // a tag edit moves nothing; renaming back restores the original paths
  await api(`/api/shoots/${nov.id}`, { method: 'PATCH', json: { tags: ['coast'] } });
  assert.equal((await clip(drone.id)).relPath, d.relPath);
  await rename(nov.id, 'Hamburg');
  assert.equal((await clip(drone.id)).relPath, drone.relPath);
  assert.equal((await clip(phone.id)).relPath, phone.relPath);
});

test('teams, clients, projects and who sees what', async () => {
  token = admin;
  const all = await (await api('/api/sync?since=0')).json();
  const nov = all.shoots.find((s: any) => s.startAt.startsWith('2026-11-05'));
  assert.equal(nov.projectId, null); // new footage starts in the Inbox

  // admin builds the organization
  const team = await (await api('/api/teams', { method: 'POST', json: { name: 'Film crew', color: '#E85AD8' } })).json();
  const client = await (await api('/api/clients', { method: 'POST', json: { name: 'Port Authority', contact: 'Jana', email: 'jana@example.com', teamId: team.id } })).json();
  const project = await (await api('/api/projects', { method: 'POST', json: { name: 'Harbour film', teamId: team.id, clientId: client.id, status: 'shooting', dueOn: '2026-12-20' } })).json();
  assert.equal(project.clientId, client.id);
  assert.equal(project.status, 'shooting');
  const member = await (await api('/api/users', { method: 'POST', json: { name: 'Mia', email: 'mia@example.com', password: viewerPw } })).json();
  assert.equal(member.role, 'member');
  assert.equal(member.mustChangePassword, true); // temporary password from the admin

  // a member outside the team sees nothing and cannot edit
  const mia = await login('mia@example.com', viewerPw);
  token = mia.token;
  let view = await (await api('/api/sync?since=0')).json();
  assert.equal(view.shoots.length, 0);
  assert.equal(view.projects.length, 0);
  const cursor = view.seq;
  assert.equal((await api('/api/teams', { method: 'POST', json: { name: 'Nope' } })).status, 403);
  assert.equal((await api('/api/users')).status, 200);

  // join as viewer, shoot goes into the project → member gets a full copy with it
  token = admin;
  await api(`/api/teams/${team.id}/members/${member.user ? member.user.id : member.id}`, { method: 'PUT', json: { role: 'viewer' } });
  const beforeMove = (await (await api('/api/sync?since=0')).json()).seq;
  const moved = await (await api(`/api/shoots/${nov.id}`, { method: 'PATCH', json: { projectId: project.id, notes: 'Day 1' } })).json();
  const afterMove = await (await api(`/api/sync?since=${beforeMove}`)).json();
  assert.equal(afterMove.projects.find((p: any) => p.id === project.id)?.shootCount, 1, 'project totals sync after a move');
  assert.equal(moved.projectId, project.id);
  token = mia.token;
  view = await (await api(`/api/sync?since=${cursor}`)).json();
  assert.equal(view.full, true);
  assert.deepEqual(view.shoots.map((s: any) => s.id), [nov.id]);
  assert.equal(view.projects[0].shootCount, 1);
  assert.equal(view.clients[0].name, 'Port Authority');
  assert.equal(view.teams[0].members[0].role, 'viewer');
  const clip = view.assets[0];
  assert.equal((await api(`/api/assets/${clip.id}/poster.jpg`)).status, 200);
  assert.equal((await api(`/api/assets/${clip.id}`, { method: 'PATCH', json: { rating: 1 } })).status, 403); // viewer
  assert.equal((await api(`/api/projects/${project.id}`, { method: 'PATCH', json: { status: 'editing' } })).status, 403);

  // editor may rate; manager may run the project
  token = admin;
  await api(`/api/teams/${team.id}/members/${mia.user.id}`, { method: 'PUT', json: { role: 'editor' } });
  token = mia.token;
  assert.equal((await api(`/api/assets/${clip.id}`, { method: 'PATCH', json: { rating: 2 } })).status, 200);
  token = admin;
  await api(`/api/teams/${team.id}/members/${mia.user.id}`, { method: 'PUT', json: { role: 'manager' } });
  token = mia.token;
  assert.equal((await (await api(`/api/projects/${project.id}`, { method: 'PATCH', json: { status: 'editing' } })).json()).status, 'editing');

  // own account: current password needed, then the temporary password is gone
  assert.equal((await api('/api/me', { method: 'PATCH', json: { password: newPw, currentPassword: badPw } })).status, 403);
  const updated = await (await api('/api/me', { method: 'PATCH', json: { email: 'mia@studio.example', password: newPw, currentPassword: viewerPw } })).json();
  assert.equal(updated.mustChangePassword, false);
  assert.equal((await login('mia@studio.example', newPw)).user.name, 'Mia');

  // admins: cannot delete themselves or the last admin; deactivating signs a user out
  token = admin;
  // Two-factor: setup, enable with a first code, sign-in asks for it, backup codes work once, disable needs the password.
  token = mia.token;
  const { code: totpCode } = await import('../dist/auth/totp.js');
  const setup = await (await api('/api/me/2fa/setup', { method: 'POST' })).json();
  assert.match(setup.url, /^otpauth:\/\/totp\//);
  assert.equal((await api('/api/me/2fa/enable', { method: 'POST', json: { code: '000000' } })).status, 400);
  const on = await (await api('/api/me/2fa/enable', { method: 'POST', json: { code: totpCode(setup.secret) } })).json();
  assert.equal(on.backupCodes.length, 8);
  const login2 = (json: unknown) => fetch(base + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(json) });
  let lr = await login2({ email: 'mia@studio.example', password: newPw });
  assert.equal(lr.status, 401);
  assert.equal((await lr.json()).errors.code, 'required');
  assert.equal((await login2({ email: 'mia@studio.example', password: newPw, code: '123456' })).status, 401);
  assert.equal((await login2({ email: 'mia@studio.example', password: newPw, code: totpCode(setup.secret) })).status, 200);
  assert.equal((await login2({ email: 'mia@studio.example', password: newPw, code: on.backupCodes[0] })).status, 200);
  assert.equal((await login2({ email: 'mia@studio.example', password: newPw, code: on.backupCodes[0] })).status, 401, 'backup codes work once');
  assert.equal((await api('/api/me/2fa/disable', { method: 'POST', json: { currentPassword: 'nope' } })).status, 403);
  assert.equal((await (await api('/api/me/2fa/disable', { method: 'POST', json: { currentPassword: newPw } })).json()).enabled, false);
  token = admin;
  // Audit log (admins only) and access end dates: an ended account can't sign in and its tokens stop working.
  const audit = await (await api('/api/admin/audit')).json();
  assert.ok(audit.items.some((i: any) => i.action === 'Signed in'));
  assert.ok(audit.items.some((i: any) => i.action === 'POST /api/me/2fa/enable' && i.actorId === mia.user.id));
  assert.ok(!audit.items.some((i: any) => /password/i.test(JSON.stringify(i)) && i.action.startsWith('PATCH')), 'no bodies');
  const people = await (await api('/api/users')).json();
  assert.equal(people.find((u: any) => u.id === mia.user.id).security.twoFactor, false);
  assert.equal((await api('/api/users/' + mia.user.id, { method: 'PATCH', json: { accessUntil: 'soon' } })).status, 400);
  assert.equal((await (await api('/api/users/' + mia.user.id, { method: 'PATCH', json: { accessUntil: '2020-01-31' } })).json()).accessUntil, '2020-01-31');
  const miaToken = (await login2({ email: 'mia@studio.example', password: newPw })).status;
  assert.equal(miaToken, 403, 'access ended');
  assert.equal((await api('/api/users/' + mia.user.id, { method: 'PATCH', json: { accessUntil: null } })).status, 200);
  token = mia.token;
  assert.equal((await api('/api/admin/audit')).status, 403);
  token = admin;
  // Passkeys: options carry the workspace as relying party; unknown tickets and unstarted registrations are refused.
  const regOpts = await (await api('/api/me/passkeys/options', { method: 'POST' })).json();
  assert.ok(regOpts.challenge && regOpts.rp?.id, 'registration options name the relying party');
  assert.deepEqual(await (await api('/api/me/passkeys')).json(), []);
  const lo = await (await fetch(base + '/api/passkeys/login/options', { method: 'POST' })).json();
  assert.ok(lo.ticket && lo.options.challenge);
  assert.equal((await fetch(base + '/api/passkeys/login', { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ticket: 'nope', response: { id: 'x' } }) })).status, 401);
  const prefs = await (await api('/api/me/notifications')).json();
  assert.ok(prefs.kinds.some((k: any) => k.id === 'comment.mention' && k.allowed));
  assert.equal((await api('/api/me/notifications', { method: 'PATCH', json: { digest: ['bogus'] } })).status, 400);
  const saved = await (await api('/api/me/notifications', { method: 'PATCH', json: { email: ['task.assigned'], digest: ['clients', 'imports'], quietFrom: '20:00', quietTo: '07:00' } })).json();
  assert.deepEqual(saved.email, ['task.assigned']);
  assert.deepEqual(saved.digest, ['clients', 'imports']);
  const meNow = await (await api('/api/me')).json();
  assert.equal((await api(`/api/users/${meNow.user.id}`, { method: 'DELETE' })).status, 409);
  assert.equal((await api(`/api/users/${meNow.user.id}`, { method: 'PATCH', json: { role: 'member' } })).status, 409);
  await api(`/api/users/${mia.user.id}`, { method: 'PATCH', json: { active: false } });
  token = mia.token;
  assert.equal((await api('/api/sync?since=0')).status, 401);

  // deleting the project puts its shoots back into the Inbox
  token = admin;
  assert.equal((await api(`/api/projects/${project.id}`, { method: 'DELETE' })).status, 204);
  const after = await (await api('/api/sync?since=0')).json();
  assert.equal(after.shoots.find((s: any) => s.id === nov.id).projectId, null);
  assert.equal((await api('/api/teams/' + team.id, { method: 'DELETE' })).status, 204);
  assert.equal((await fetch(`${base}/admin`)).headers.get('content-type'), 'text/html; charset=utf-8');
  const page = await fetch(`${base}/admin`), app = await fetch(`${base}/admin/app.js`);
  assert.match(page.headers.get('content-security-policy')!, /script-src 'self'/);
  assert.match(await page.text(), /<script src="\/admin\/app.js"><\/script>/);
  assert.equal(app.headers.get('content-type'), 'text/javascript; charset=utf-8');
  assert.match(await app.text(), /pages\.search = /);
  const work = await fetch(`${base}/admin/work.js`);
  assert.equal(work.headers.get('content-type'), 'text/javascript; charset=utf-8');
  assert.match(await work.text(), /pages\.board = /);
});

test('delete footage to the Trash, restore it, purge it, and who may delete', async () => {
  token = admin;
  let all = await (await api('/api/sync?since=0')).json();
  const nov = all.shoots.find((s: any) => s.startAt.startsWith('2026-11-05'));
  const oct = all.shoots.find((s: any) => s.startAt.startsWith('2026-10-19'));
  const jul = all.shoots.find((s: any) => s.startAt.startsWith('2026-07-02'));
  const phone = all.assets.find((a: any) => a.fileName === 'IMG_8018.MOV');
  const libFile = join(dir, 'library', phone.relPath);
  assert.ok(existsSync(libFile));

  // people without rights cannot delete (and cannot even see Inbox footage of others)
  const team = await (await api('/api/teams', { method: 'POST', json: { name: 'Edit suite' } })).json();
  const project = await (await api('/api/projects', { method: 'POST', json: { name: 'Coast', teamId: team.id } })).json();
  await api(`/api/shoots/${oct.id}`, { method: 'PATCH', json: { projectId: project.id } });
  const ed = await (await api('/api/users', { method: 'POST', json: { name: 'Ed', email: 'ed@example.com', password: viewerPw } })).json();
  await api(`/api/teams/${team.id}/members/${ed.id}`, { method: 'PUT', json: { role: 'editor' } });
  const edToken = (await login('ed@example.com', viewerPw)).token;
  token = edToken;
  assert.equal((await api(`/api/assets/${phone.id}`, { method: 'DELETE' })).status, 404); // Inbox of someone else
  assert.equal((await api(`/api/shoots/${oct.id}`, { method: 'DELETE' })).status, 403); // editor
  token = admin;
  await api(`/api/teams/${team.id}/members/${ed.id}`, { method: 'PUT', json: { role: 'manager' } });

  // delete one clip: gone everywhere, file in the Trash
  const before = (await (await api('/api/sync?since=0')).json()).seq;
  assert.equal((await api(`/api/assets/${phone.id}`, { method: 'DELETE' })).status, 204);
  const delta = await (await api(`/api/sync?since=${before}`)).json();
  assert.ok(delta.deleted.some((d: any) => d.entity === 'asset' && d.id === phone.id));
  assert.equal(delta.shoots.find((s: any) => s.id === nov.id).assetCount, 1);
  assert.ok(!existsSync(libFile));
  assert.equal((await api(`/api/assets/${phone.id}/poster.jpg`)).status, 404);
  let trash = await (await api('/api/trash')).json();
  assert.equal(trash[0].kind, 'clips');
  assert.equal(trash[0].label, 'IMG_8018.MOV');

  // restore it: same file, same id, poster back
  assert.equal((await api(`/api/trash/${trash[0].id}/restore`, { method: 'POST' })).status, 200);
  assert.ok(existsSync(libFile));
  assert.equal((await api(`/api/assets/${phone.id}/poster.jpg`)).status, 200);
  assert.equal((await (await api('/api/trash')).json()).length, 0);

  // a manager deletes a whole shoot of their team, then restores it
  token = edToken;
  assert.equal((await api(`/api/shoots/${oct.id}`, { method: 'DELETE' })).status, 204);
  trash = await (await api('/api/trash')).json(); // managers see what they deleted
  assert.equal(trash.length, 1);
  assert.equal(trash[0].kind, 'shoot');
  token = admin;
  all = await (await api('/api/sync?since=0')).json();
  assert.ok(!all.shoots.some((s: any) => s.id === oct.id));
  token = edToken;
  await api(`/api/trash/${trash[0].id}/restore`, { method: 'POST' });
  token = admin;
  all = await (await api('/api/sync?since=0')).json();
  assert.equal(all.shoots.find((s: any) => s.id === oct.id).projectId, project.id);

  // admin deletes a shoot and empties it from the Trash: files are gone for good
  const julFile = join(dir, 'library', all.assets.find((a: any) => a.shootId === jul.id).relPath);
  await api(`/api/shoots/${jul.id}`, { method: 'DELETE' });
  const entry = (await (await api('/api/trash')).json())[0];
  token = edToken;
  assert.equal((await api(`/api/trash/${entry.id}`, { method: 'DELETE' })).status, 403);
  token = admin;
  assert.equal((await api(`/api/trash/${entry.id}`, { method: 'DELETE' })).status, 204);
  assert.ok(!existsSync(julFile));
  assert.ok(!existsSync(join(dir, 'library', '.trash', entry.id)));
});

test('search, frame-accurate comments with mentions, activity feed and who sees what', async () => {
  token = admin;
  const lib = await (await api('/api/sync?since=0')).json();
  const clip = lib.assets.find((a: any) => a.fileName === 'DJI_0830.MP4');
  assert.ok(clip, 'drone clip still in the library');
  const team = await (await api('/api/teams', { method: 'POST', json: { name: 'Edit' } })).json();
  const project = await (await api('/api/projects', { method: 'POST', json: { name: 'Elbe reel', teamId: team.id } })).json();
  assert.equal((await api(`/api/shoots/${clip.shootId}`, { method: 'PATCH', json: { projectId: project.id } })).status, 200);
  // In and out points, a comment with a drawing on the frame, and who else is on the shoot.
  assert.equal((await api(`/api/assets/${clip.id}`, { method: 'PATCH', json: { inPoint: 2, outPoint: 1 } })).status, 400, 'out before in');
  const ranged = await (await api(`/api/assets/${clip.id}`, { method: 'PATCH', json: { inPoint: 0.5, outPoint: 1.25 } })).json();
  assert.equal(ranged.inPoint, 0.5); assert.equal(ranged.outPoint, 1.25);
  assert.match(await (await api(`/api/shoots/${clip.shootId}/fcpxml?preset=chronological&root=%2FVolumes%2FFootage`)).text(), /start="[1-9]\d*\/\d+s"/, 'export starts at the in point');
  await api(`/api/assets/${clip.id}`, { method: 'PATCH', json: { inPoint: null, outPoint: null } });
  const drawn = await (await api(`/api/assets/${clip.id}/comments`, { method: 'POST', json: { body: 'Logo here', timecode: 1, drawing: [[[0.1, 0.1], [0.2, 0.25]], [[2, 2]], 'x'] } })).json();
  assert.deepEqual(drawn.drawing ?? (await (await api(`/api/assets/${clip.id}/comments`)).json()).find((c: any) => c.id === drawn.id).drawing, [[[0.1, 0.1], [0.2, 0.25]]], 'bad strokes dropped');
  assert.equal((await api('/api/comments/' + drawn.id, { method: 'DELETE' })).status, 204);
  assert.equal((await api('/api/presence', { method: 'POST', json: { shootId: clip.shootId, clipId: clip.id, t: 3, playing: true } })).status, 204);
  assert.deepEqual(await (await api('/api/presence?shootId=' + clip.shootId)).json(), [], 'you are not listed to yourself');
  assert.equal((await api('/api/presence?shootId=nope')).status, 404);
  const jonasPw = randomUUID(), lenaPw = randomUUID();
  const jonas = await (await api('/api/users', { method: 'POST', json: { name: 'Jonas Schulz', email: 'jonas@example.com', password: jonasPw } })).json();
  await (await api('/api/users', { method: 'POST', json: { name: 'Lena Vogt', email: 'lena@example.com', password: lenaPw } })).json();
  await api(`/api/teams/${team.id}/members/${jonas.id}`, { method: 'PUT', json: { role: 'viewer' } });

  // Comments: timecode, mentions only of people who can see the clip, count in sync, replies, resolve rights.
  const c = await (await api(`/api/assets/${clip.id}/comments`, { method: 'POST', json: { body: 'Horizon tilts here, @Jonas and @Lena check', timecode: 1.48 } })).json();
  assert.equal(c.timecode, 1.48);
  assert.deepEqual(c.mentions, [jonas.id], 'Lena cannot see the clip, so she is not mentioned');
  assert.equal((await api(`/api/assets/${clip.id}/comments`, { method: 'POST', json: { body: '  ' } })).status, 400);
  const synced = await (await api('/api/sync?since=0')).json();
  assert.equal(synced.assets.find((a: any) => a.id === clip.id).comments, 1);

  token = (await login('jonas@example.com', jonasPw)).token;
  const reply = await (await api(`/api/assets/${clip.id}/comments`, { method: 'POST', json: { body: 'Seen, will stabilise', parentId: c.id } })).json();
  assert.equal(reply.parentId, c.id);
  assert.equal((await api(`/api/comments/${c.id}`, { method: 'PATCH', json: { resolved: true } })).status, 403, 'viewers cannot resolve');
  assert.equal((await api(`/api/comments/${c.id}`, { method: 'PATCH', json: { body: 'mine now' } })).status, 403, 'only the author edits');
  const feed = await (await api('/api/activity')).json();
  assert.ok(feed.items.some((i: any) => i.kind === 'comment.created' && i.text.includes('commented on DJI_0830.MP4')));
  assert.ok((await (await api('/api/activity/unread')).json()).count >= 1);
  assert.equal((await api('/api/activity/seen', { method: 'POST' })).status, 204);
  assert.equal((await (await api('/api/activity/unread')).json()).count, 0);
  assert.ok((await (await api('/api/activity')).json()).seenAt, 'the feed says when the user last caught up');

  // Search finds clips by file name, camera and comment text; scope follows visibility.
  assert.ok((await (await api('/api/search?q=stabil')).json()).clips.some((x: any) => x.id === clip.id), 'comment text is searchable');
  token = (await login('lena@example.com', lenaPw)).token;
  assert.equal((await api(`/api/assets/${clip.id}/comments`)).status, 404);
  const none = await (await api('/api/search?q=dji')).json();
  assert.equal(none.clips.length + none.shoots.length, 0);
  assert.equal((await (await api('/api/activity')).json()).items.length, 0);

  token = admin;
  const found = await (await api('/api/search?q=dji')).json();
  assert.equal(found.clips[0].id, clip.id);
  assert.equal(found.clips[0].shootName, lib.shoots.find((s: any) => s.id === clip.shootId).name);
  assert.equal((await (await api(`/api/search?q=dji&projectId=${project.id}`)).json()).clips.length, 1);
  assert.equal((await api(`/api/comments/${c.id}`, { method: 'PATCH', json: { resolved: true } })).status, 200);
  const items = (await (await api(`/api/activity?projectId=${project.id}`)).json()).items;
  assert.ok(items.some((i: any) => i.kind === 'project.created' && i.text.includes('Elbe reel')));
  const all = (await (await api('/api/activity')).json()).items;
  const commented = all.find((i: any) => i.kind === 'comment.created');
  assert.match(commented.link, new RegExp(`^#/shoots/${clip.shootId}\\?clip=${clip.id}`));
  assert.ok(all.some((i: any) => i.kind === 'comment.resolved') && all.some((i: any) => i.kind === 'user.invited'));
  assert.equal((await api(`/api/comments/${c.id}`, { method: 'DELETE' })).status, 204);
  assert.equal((await (await api(`/api/assets/${clip.id}/comments`)).json()).length, 0, 'replies go with their comment');
});

test('deliveries: versions, client page with password, notes, approval, team replies, activity', async () => {
  token = admin;
  const lib = await (await api('/api/sync?since=0')).json();
  const clip = lib.assets.find((a: any) => a.fileName === 'DJI_0830.MP4');
  const shoot = lib.shoots.find((s: any) => s.id === clip.shootId);
  assert.ok(shoot.projectId, 'the drone shoot was filed into a project earlier');
  const other = lib.assets.find((a: any) => a.shootId !== clip.shootId);
  const pw = randomUUID();

  assert.equal((await api('/api/deliveries', { method: 'POST', json: { projectId: shoot.projectId, title: 'Cut 1', assetIds: [other.id] } })).status, 400, 'clips must come from the project');
  assert.equal((await api('/api/deliveries', { method: 'POST', json: { projectId: shoot.projectId, title: 'Cut 1', assetIds: [clip.id], recipients: 'not-an-email' } })).status, 400);
  const d = await (await api('/api/deliveries', { method: 'POST', json: { projectId: shoot.projectId, title: 'Elbe reel, cut 1', message: 'First cut',
    recipients: ['jana@example.com'], password: pw, download: false, assetIds: [clip.id], note: 'Rough cut' } })).json();
  assert.equal(d.status, 'draft');
  assert.equal(d.versions.length, 1);
  assert.match(d.url, /\/d\/[\w-]{20,}$/);
  const path = new URL(d.url).pathname;

  // Locked page, wrong and right password, then the client page.
  let r = await fetch(base + path);
  assert.equal(r.status, 401);
  assert.match(await r.text(), /type="password"/);
  r = await fetch(base + path, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'password=nope' });
  assert.ok(!r.headers.get('set-cookie'));
  r = await fetch(base + path, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'password=' + encodeURIComponent(pw) });
  const cookie = r.headers.get('set-cookie')!.split(';')[0];
  const page = await (await fetch(base + path, { headers: { cookie } })).text();
  assert.match(page, /Elbe reel, cut 1/);
  assert.match(page, new RegExp(clip.id));
  const client = (p: string, json: unknown) => fetch(base + path + p, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(json) });
  assert.equal((await fetch(base + path + `/a/${clip.id}/poster.jpg`)).status, 401, 'media needs the unlock cookie');
  assert.equal((await fetch(base + path + `/a/${clip.id}/poster.jpg`, { headers: { cookie } })).status, 200);
  assert.equal((await fetch(base + path + `/a/${other.id}/poster.jpg`, { headers: { cookie } })).status, 404, 'only delivered clips');
  assert.equal((await fetch(base + path + `/a/${clip.id}/original`, { headers: { cookie } })).status, 403, 'downloads are off for this delivery');

  // Client notes and decision; the team replies and adds version 2; deciding on an old version is refused.
  const v1 = d.versions[0].id;
  assert.equal((await client('/notes', { versionId: v1, assetId: clip.id, body: 'Logo too small' })).status, 400, 'name required');
  assert.equal((await client('/notes', { versionId: v1, assetId: clip.id, name: 'Jana Peters', body: 'Logo too small', timecode: 1.2 })).status, 200);
  assert.equal((await client('/decision', { versionId: v1, decision: 'changes', name: 'Jana Peters', note: 'See notes' })).status, 200);
  let team = await (await api('/api/deliveries/' + d.id)).json();
  assert.equal(team.status, 'changes');
  assert.equal(team.versions[0].notes[0].author, 'Jana Peters');
  assert.equal((await api(`/api/deliveries/${d.id}/notes`, { method: 'POST', json: { versionId: v1, assetId: clip.id, body: 'Fixed in v2' } })).status, 200);
  team = await (await api(`/api/deliveries/${d.id}/versions`, { method: 'POST', json: { assetIds: [clip.id], note: 'Bigger logo' } })).json();
  assert.deepEqual(team.versions.map((v: any) => v.number), [1, 2]);
  assert.equal((await client('/decision', { versionId: v1, decision: 'approved', name: 'Jana Peters' })).status, 409);
  assert.equal((await client('/decision', { versionId: team.versions[1].id, decision: 'approved', name: 'Jana Peters' })).status, 200);
  assert.equal((await (await api('/api/deliveries/' + d.id)).json()).status, 'approved');
  assert.equal((await api(`/api/deliveries/${d.id}/send`, { method: 'POST' })).status, 200);

  // Downloads that unlock with approval; the page remembers it was opened; one-time codes answer the same for any address.
  team = await (await api('/api/deliveries/' + d.id, { method: 'PATCH', json: { download: true, downloadAfterApproval: true, watermark: true, remindDays: 3 } })).json();
  assert.equal(team.downloadAfterApproval, true);
  assert.equal(team.remindDays, 3);
  assert.ok(team.openedAt, 'the client page was opened');
  assert.equal((await fetch(base + path + `/a/${clip.id}/original`, { headers: { cookie } })).status, 200, 'newest version is approved');
  await api(`/api/deliveries/${d.id}/versions`, { method: 'POST', json: { assetIds: [clip.id], note: 'Colour pass' } });
  assert.equal((await fetch(base + path + `/a/${clip.id}/original`, { headers: { cookie } })).status, 403, 'version 3 is not approved yet');
  assert.match(await (await fetch(base + path, { headers: { cookie } })).text(), /"downloadsOpen":false/);
  assert.equal((await api('/api/deliveries/' + d.id, { method: 'PATCH', json: { remindDays: 99 } })).status, 400);
  r = await fetch(base + path + '/code', { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'email=someone%40else.com' });
  assert.equal(r.status, 303);
  assert.match(r.headers.get('location')!, /\?code=sent$/);
  r = await fetch(base + path, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'code=123456' });
  assert.ok(!r.headers.get('set-cookie'), 'a code that was never sent opens nothing');

  const feed = (await (await api('/api/activity')).json()).items;
  assert.ok(feed.some((i: any) => i.kind === 'delivery.decision' && i.text === 'Jana Peters approved Elbe reel, cut 1' && i.link === `#/deliveries/${d.id}`));
  assert.ok(feed.some((i: any) => i.kind === 'delivery.note' && i.text.includes('Jana Peters left a note')));
  assert.equal((await (await api('/api/deliveries?projectId=' + shoot.projectId)).json()).length, 1);
  assert.equal((await api('/api/deliveries/' + d.id, { method: 'DELETE' })).status, 204);
  assert.equal((await fetch(base + path, { headers: { cookie } })).status, 404, 'deleted deliveries stop working');
});

test('task board: create, assign team members only, move between columns, task from a clip, activity, rights', async () => {
  token = admin;
  const lib = await (await api('/api/sync?since=0')).json();
  const clip = lib.assets.find((a: any) => a.fileName === 'DJI_0830.MP4');
  const shoot = lib.shoots.find((s: any) => s.id === clip.shootId);
  const team = lib.teams.find((t: any) => t.id === lib.projects.find((p: any) => p.id === shoot.projectId).teamId);
  const outsider = (await (await api('/api/users')).json()).find((u: any) => !team.members.some((m: any) => m.userId === u.id) && u.role !== 'admin');
  const member = team.members[0];

  assert.equal((await api('/api/tasks', { method: 'POST', json: { projectId: shoot.projectId, title: '' } })).status, 400);
  assert.equal((await api('/api/tasks', { method: 'POST', json: { projectId: shoot.projectId, title: 'Grade drone shots', assigneeId: outsider.id } })).status, 400, 'only team members');
  const t1 = await (await api('/api/tasks', { method: 'POST', json: { projectId: shoot.projectId, title: 'Grade drone shots', assigneeId: member.userId, dueOn: '2026-12-04' } })).json();
  const t2 = await (await api('/api/tasks', { method: 'POST', json: { projectId: shoot.projectId, title: 'Music licence' } })).json();
  assert.equal(t1.status, 'todo');
  assert.ok(t2.position > t1.position, 'new tasks go to the end of the column');
  assert.equal((await api('/api/tasks/' + t1.id, { method: 'PATCH', json: { dueOn: 'next week' } })).status, 400);
  const moved = await (await api('/api/tasks/' + t2.id, { method: 'PATCH', json: { status: 'doing', position: 0.5 } })).json();
  assert.equal(moved.status, 'doing');
  const fromClip = await (await api('/api/tasks', { method: 'POST', json: { assetId: clip.id, title: 'Stabilise the end', timecode: 1.2 } })).json();
  assert.equal(fromClip.projectId, shoot.projectId);
  assert.equal(fromClip.shootId, shoot.id);
  assert.equal((await api('/api/tasks/' + t1.id, { method: 'PATCH', json: { status: 'done' } })).status, 200);

  const board = await (await api('/api/tasks?projectId=' + shoot.projectId)).json();
  assert.deepEqual(board.map((t: any) => t.title).sort(), ['Grade drone shots', 'Music licence', 'Stabilise the end']);
  const feed = (await (await api('/api/activity')).json()).items;
  assert.ok(feed.some((i: any) => i.kind === 'task.done' && i.text.endsWith('finished “Grade drone shots”') && i.link === `#/board?project=${shoot.projectId}`));
  assert.ok(feed.some((i: any) => i.kind === 'task.created' && i.text.includes('for ')));

  // A viewer on the team sees the board but cannot change it; someone outside sees nothing.
  const viewerPw = randomUUID();
  const v = await (await api('/api/users', { method: 'POST', json: { name: 'Vera Viewer', email: 'vera@example.com', password: viewerPw } })).json();
  await api(`/api/teams/${team.id}/members/${v.id}`, { method: 'PUT', json: { role: 'viewer' } });
  token = (await login('vera@example.com', viewerPw)).token;
  assert.equal((await (await api('/api/tasks?projectId=' + shoot.projectId)).json()).length, 3);
  assert.equal((await api('/api/tasks/' + t2.id, { method: 'PATCH', json: { status: 'done' } })).status, 403);
  token = admin;
  assert.equal((await api('/api/tasks/' + t2.id, { method: 'DELETE' })).status, 204);
});

test('schedule: shoot days with call sheets, validation, crew and gear conflicts, activity, rights', async () => {
  token = admin;
  const lib = await (await api('/api/sync?since=0')).json();
  const project = lib.projects[0];
  const me = await (await api('/api/me')).json();
  const other = await (await api('/api/projects', { method: 'POST', json: { name: 'Dolomites reel', teamId: project.teamId } })).json();

  assert.equal((await api('/api/schedule', { method: 'POST', json: { projectId: project.id, title: 'Pick-ups', date: '4 Dec' } })).status, 400);
  assert.equal((await api('/api/schedule', { method: 'POST', json: { projectId: project.id, title: 'Pick-ups', date: '2026-12-04', callTime: '7:30' } })).status, 400);
  const a = await (await api('/api/schedule', { method: 'POST', json: { projectId: project.id, title: 'Pick-ups', date: '2026-12-04', callTime: '07:30', wrapTime: '13:00',
    location: 'Harbour office, Pier 3', crew: [{ name: 'Admin', role: 'Director', userId: me.user.id }, { name: '' }], gear: [{ item: 'DJI Mavic 4 Pro', who: 'JS' }],
    shots: [{ shot: 'Harbour master at desk, wide', camera: 'A FX3', lens: '24 mm', time: '08:00' }, { shot: 'Reveal over terminal', camera: 'B Mavic 4', time: '25:00' }] } })).status;
  assert.equal(a, 400, 'shot times are checked too');
  const day1 = await (await api('/api/schedule', { method: 'POST', json: { projectId: project.id, title: 'Pick-ups', date: '2026-12-04', callTime: '07:30',
    location: 'Harbour office, Pier 3', crew: [{ name: 'Admin', role: 'Director', userId: me.user.id }, { name: '' }], gear: [{ item: 'DJI Mavic 4 Pro', who: 'JS' }],
    shots: [{ shot: 'Harbour master at desk, wide', camera: 'A FX3', time: '08:00' }] } })).json();
  assert.equal(day1.crew.length, 1, 'empty rows are dropped');
  assert.deepEqual(day1.conflicts, []);
  const day2 = await (await api('/api/schedule', { method: 'POST', json: { projectId: other.id, title: 'Seceda sunrise', date: '2026-12-04',
    crew: [{ name: 'Admin', role: 'Drone', userId: me.user.id }], gear: [{ item: 'dji mavic 4 pro' }] } })).json();
  assert.deepEqual(day2.conflicts.sort(), ['Admin is also on “Pick-ups”', 'DJI Mavic 4 Pro is also booked for “Pick-ups”'.replace('DJI Mavic 4 Pro', 'dji mavic 4 pro')].sort());
  assert.equal((await (await api('/api/schedule/' + day1.id)).json()).conflicts.length, 2, 'both days see the clash');

  const month = await (await api('/api/schedule?from=2026-12-01&to=2026-12-31')).json();
  assert.deepEqual(month.map((d: any) => d.title).sort(), ['Pick-ups', 'Seceda sunrise']);
  assert.equal((await (await api('/api/schedule?from=2026-11-01&to=2026-11-30')).json()).length, 0);
  const done = await (await api('/api/schedule/' + day1.id, { method: 'PATCH', json: { shots: [{ ...day1.shots[0], done: true }] } })).json();
  assert.equal(done.shots[0].done, true);
  const sent = await (await api(`/api/schedule/${day1.id}/send`, { method: 'POST' })).json();
  assert.equal(sent.sentTo, 1);
  assert.ok(sent.sentAt);
  const feed = (await (await api('/api/activity')).json()).items;
  assert.ok(feed.some((i: any) => i.kind === 'shootday.planned' && i.text.includes('planned Pick-ups on 4 Dec') && i.link === `#/schedule/${day1.id}`));
  assert.ok(feed.some((i: any) => i.kind === 'shootday.sent'));

  // Someone outside the team sees nothing.
  const pw = randomUUID();
  await api('/api/users', { method: 'POST', json: { name: 'Olga Outside', email: 'olga@example.com', password: pw } });
  token = (await login('olga@example.com', pw)).token;
  assert.equal((await (await api('/api/schedule')).json()).length, 0);
  assert.equal((await api('/api/schedule/' + day1.id)).status, 404);
  token = admin;
  assert.equal((await api('/api/schedule/' + day2.id, { method: 'DELETE' })).status, 204);
});

test('import queue: retry failed jobs, clear finished ones', async () => {
  token = admin;
  assert.equal((await api('/api/admin/jobs/999999/retry', { method: 'POST' })).status, 404);
  const c = new pg.Client({ connectionString: db.url }); await c.connect();
  await c.query(`INSERT INTO jobs (path, status, error, updated_at) VALUES ('/nowhere/MISSING.MP4', 'failed', 'gone', now())`);
  await c.end();
  assert.deepEqual(await (await api('/api/admin/jobs/retry', { method: 'POST' })).json(), { retried: 1 });
  const s = await waitForQueue(1);
  assert.equal(s.recent.find((j: any) => j.path === '/nowhere/MISSING.MP4').status, 'failed', 'ran again and failed again');
  const { cleared } = await (await api('/api/admin/jobs', { method: 'DELETE' })).json();
  assert.ok(cleared >= 2);
  assert.equal((await (await api('/api/status')).json()).recent.length, 0);
});

test('custom roles: permission sets per team, the apps see the base role, deleting falls back', async () => {
  token = admin;
  const builtIn = await (await api('/api/roles')).json();
  assert.deepEqual(builtIn.roles.map((r: any) => r.id), ['manager', 'editor', 'viewer']);
  assert.equal((await api('/api/roles', { method: 'POST', json: { name: 'Editor' } })).status, 400, 'built-in names are taken');
  assert.equal((await api('/api/roles', { method: 'POST', json: { name: 'X', perms: ['nope'] } })).status, 400);
  const role = await (await api('/api/roles', { method: 'POST', json: { name: 'Freelancer', base: 'editor', perms: ['footage.edit', 'resolve.export'] } })).json();
  assert.equal((await api('/api/roles', { method: 'POST', json: { name: 'Freelancer' } })).status, 409);

  const team = await (await api('/api/teams', { method: 'POST', json: { name: 'Freelance crew' } })).json();
  const project = await (await api('/api/projects', { method: 'POST', json: { name: 'Night timelapse', teamId: team.id } })).json();
  const synced = await (await api('/api/sync?since=0')).json(), shoot = synced.shoots[0];
  assert.equal((await api('/api/shoots/' + shoot.id, { method: 'PATCH', json: { projectId: project.id } })).status, 200);
  const asset = synced.assets.find((a: any) => a.shootId === shoot.id);
  const made = await (await api('/api/users', { method: 'POST', json: { name: 'Lena', email: 'freelancer@example.com', password: freelancerPw } })).json();
  const lena = made.user ?? made;
  assert.equal((await api(`/api/teams/${team.id}/members/${lena.id}`, { method: 'PUT', json: { role: 'boss' } })).status, 400);
  const t = await (await api(`/api/teams/${team.id}/members/${lena.id}`, { method: 'PUT', json: { role: role.id } })).json();
  assert.deepEqual(t.members.map((m: any) => [m.role, m.roleName]), [['editor', 'Freelancer']], 'apps read the base role');

  token = (await login('freelancer@example.com', freelancerPw)).token;
  const meNow = await (await api('/api/me')).json();
  assert.deepEqual(meNow.teams[0].perms, ['footage.edit', 'resolve.export']);
  assert.equal((await api('/api/assets/' + asset.id, { method: 'PATCH', json: { rating: 4 } })).status, 200, 'footage.edit');
  assert.equal((await api('/api/shares', { method: 'POST', json: { shootId: shoot.id } })).status, 403, 'no shares.create');
  assert.equal((await api('/api/tasks', { method: 'POST', json: { projectId: project.id, title: 'Grade' } })).status, 403, 'no work.edit');
  assert.equal((await api(`/api/shoots/${shoot.id}/manifest`)).status, 200, 'resolve.export');
  assert.equal((await api('/api/roles', { method: 'POST', json: { name: 'Mine' } })).status, 403, 'admins make roles');

  token = admin;
  assert.equal((await api('/api/roles/' + role.id, { method: 'PATCH', json: { perms: ['footage.edit', 'shares.create'] } })).status, 200);
  assert.equal((await (await api('/api/roles')).json()).roles.find((r: any) => r.id === role.id).people, 1);
  token = (await login('freelancer@example.com', freelancerPw)).token;
  assert.equal((await api('/api/shares', { method: 'POST', json: { shootId: shoot.id } })).status, 200, 'changes apply at once');
  assert.equal((await api(`/api/shoots/${shoot.id}/manifest`)).status, 403);

  token = admin;
  assert.equal((await api('/api/roles/' + role.id, { method: 'DELETE' })).status, 204);
  token = (await login('freelancer@example.com', freelancerPw)).token;
  assert.equal((await api('/api/tasks', { method: 'POST', json: { projectId: project.id, title: 'Grade' } })).status, 200, 'back to editor');
  token = admin;
});

test('live review: one leads, others follow over SSE, a second leader is refused', async () => {
  token = admin;
  const all = await (await api('/api/sync?since=0')).json();
  const shoot = all.shoots.find((x: any) => x.projectId === all.projects.find((p: any) => p.name === 'Night timelapse').id);
  const lena = (await login('freelancer@example.com', freelancerPw)).token;
  const clip = 'clip-1';
  assert.deepEqual(await (await api('/api/presence/live', { method: 'POST', json: { shootId: shoot.id, clipId: clip, t: 3, playing: false } })).json(), { followers: 0 });

  token = lena;
  const state = await (await api('/api/presence/live?shootId=' + shoot.id)).json();
  assert.equal(state.live.leaderName, 'Admin');
  assert.equal(state.live.t, 3);
  const refused = await api('/api/presence/live', { method: 'POST', json: { shootId: shoot.id, t: 1 } });
  assert.equal(refused.status, 409);
  assert.match((await refused.json()).error, /is leading a live session/);

  const ctl = new AbortController();
  const es = await fetch(`${base}/api/presence/live/stream?shootId=${shoot.id}&token=${lena}`, { signal: ctl.signal });
  const reader = es.body!.getReader(), dec = new TextDecoder();
  let buf = '';
  const next = async () => {
    for (;;) {
      const i = buf.indexOf('\n\n');
      if (i >= 0) { const ev = buf.slice(0, i); buf = buf.slice(i + 2); if (ev.startsWith('data: ')) return JSON.parse(ev.slice(6)); continue; }
      const { value } = await reader.read(); buf += dec.decode(value);
    }
  };
  assert.equal((await next()).t, 3, 'current state first');

  token = admin;
  assert.deepEqual(await (await api('/api/presence/live', { method: 'POST', json: { shootId: shoot.id, clipId: clip, t: 10.5, playing: true } })).json(), { followers: 1 });
  const moved = await next();
  assert.deepEqual([moved.t, moved.playing, moved.clipId], [10.5, true, clip]);
  token = lena;
  assert.equal((await api('/api/presence/live?shootId=' + shoot.id, { method: 'DELETE' })).status, 204);
  token = admin;
  assert.equal((await (await api('/api/presence/live?shootId=' + shoot.id)).json()).live.t, 10.5, 'only the leader ends it');
  assert.equal((await api('/api/presence/live?shootId=' + shoot.id, { method: 'DELETE' })).status, 204);
  assert.equal(await next(), null, 'followers hear the end');
  ctl.abort();
  assert.equal((await (await api('/api/presence/live?shootId=' + shoot.id)).json()).live, null);
});

test('a finished upload with a checksum is verified, a wrong checksum is refused', async () => {
  token = admin;
  const data = Buffer.from('hangar checksum test '.repeat(100));
  const hash = createHash('sha256').update(data).digest('hex');
  const send = async (sum: string) => {
    const { id } = await (await api('/api/uploads', { method: 'POST', json: { name: 'checksum.txt', size: data.length } })).json();
    return api(`/api/uploads/${id}`, { method: 'PATCH', body: data,
      headers: { 'upload-offset': '0', 'content-type': 'application/offset+octet-stream', 'upload-sha256': sum } });
  };
  const bad = await send('0'.repeat(64));
  assert.equal(bad.status, 422);
  const good = await send(hash);
  assert.equal(good.status, 204);
  assert.equal(good.headers.get('upload-sha256'), hash);
});

test('viewing LUTs: admins upload a .cube per colour profile, everyone reads it, bad files are refused', async () => {
  token = admin;
  const cube = 'LUT_3D_SIZE 2\n' + Array.from({ length: 8 }, (_, i) => `${i & 1} ${(i >> 1) & 1} ${(i >> 2) & 1}`).join('\n') + '\n';
  const put = await api('/api/luts/' + encodeURIComponent('S-Log3') + '?name=FX3-709.cube', { method: 'PUT', body: cube, headers: { 'content-type': 'text/plain' } });
  assert.deepEqual(await put.json(), { profile: 'S-Log3', name: 'FX3-709.cube', size: 2 });
  const bad = await api('/api/luts/HLG', { method: 'PUT', body: 'LUT_3D_SIZE 2\n0 0 0\n', headers: { 'content-type': 'text/plain' } });
  assert.equal(bad.status, 400);
  assert.match((await bad.json()).error, /has 8 rows/);
  token = (await login('freelancer@example.com', freelancerPw)).token;
  assert.deepEqual((await (await api('/api/luts')).json()).map((l: any) => [l.profile, l.size]), [['S-Log3', 2]]);
  assert.equal(await (await api('/api/luts/S-Log3')).text(), cube);
  assert.equal((await api('/api/luts/S-Log3', { method: 'PUT', body: cube, headers: { 'content-type': 'text/plain' } })).status, 403);
  assert.equal((await api('/api/luts/S-Log3', { method: 'DELETE' })).status, 403);
  token = admin;
  assert.equal((await api('/api/luts/S-Log3', { method: 'DELETE' })).status, 204);
  assert.equal((await api('/api/luts/S-Log3')).status, 404);
});

test('review notes at a moment come into Resolve as markers; resolved ones and comments=0 stay out', async () => {
  token = admin;
  const all = await (await api('/api/sync?since=0')).json();
  const clip = all.assets.find((a: any) => !a.rejected && a.duration);
  const post = (body: string) => api(`/api/assets/${clip.id}/comments`, { method: 'POST', json: { body, timecode: 1.5 } });
  assert.equal((await post('Hold   this shot longer')).status, 200);
  const done = await (await post('Old note')).json();
  await api(`/api/comments/${done.id}`, { method: 'PATCH', json: { resolved: true } });
  const url = `/api/shoots/${clip.shootId}/fcpxml?preset=chronological&root=%2FVolumes%2FFootage`;
  const xml = await (await api(url)).text();
  assert.match(xml, /<marker start="[^"]+" duration="[^"]+" value="[^":]+: Hold this shot longer"\/>/);
  assert.doesNotMatch(xml, /Old note/);
  assert.doesNotMatch(await (await api(url + '&comments=0')).text(), /Hold this shot longer/);
});

test('speech and picture index: pending list, store, search finds where it was said or seen, rights', async () => {
  token = admin;
  const all = await (await api('/api/sync?since=0')).json();
  const clip = all.assets.find((a: any) => a.hasProxy);
  assert.ok(clip, 'a clip with a proxy');
  const before = await (await api('/api/analysis/pending?engine=apple-1')).json();
  assert.ok(before.clips.some((c: any) => c.id === clip.id) && before.left >= 1);
  assert.equal((await api(`/api/assets/${clip.id}/analysis`, { method: 'PUT', json: { transcript: [] } })).status, 400, 'engine required');
  const put = await api(`/api/assets/${clip.id}/analysis`, { method: 'PUT', json: { engine: 'apple-1',
    transcript: [{ t: 3.2, end: 5, text: 'Ja, ich will' }, { t: 'x', text: 'broken' }, { t: 9, end: 11, text: '' }],
    labels: [{ t: 0, end: 6, label: 'waterfall' }, { t: 6, end: 8, label: 'sky' }] } });
  assert.deepEqual(await put.json(), { engine: 'apple-1', transcript: 1, labels: 2 }, 'broken entries are dropped');
  const stored = await (await api(`/api/assets/${clip.id}/analysis`)).json();
  assert.equal(stored.transcript[0].text, 'Ja, ich will');
  const after = await (await api('/api/analysis/pending?engine=apple-1')).json();
  assert.ok(!after.clips.some((c: any) => c.id === clip.id), 'indexed clips leave the list');
  assert.ok((await (await api('/api/analysis/pending?engine=apple-2')).json()).clips.some((c: any) => c.id === clip.id), 'a newer engine indexes again');

  const spoken = await (await api('/api/search?q=will')).json();
  const hit = spoken.clips.find((c: any) => c.id === clip.id);
  assert.deepEqual(hit?.moments, [{ t: 3.2, kind: 'speech', text: 'Ja, ich will' }]);
  const seen = await (await api('/api/search?q=waterf')).json();
  assert.deepEqual(seen.clips.find((c: any) => c.id === clip.id)?.moments, [{ t: 0, kind: 'picture', text: 'waterfall' }]);

  token = (await login('freelancer@example.com', freelancerPw)).token;
  const refused = await api(`/api/assets/${clip.id}/analysis`, { method: 'PUT', json: { engine: 'x', transcript: [] } });
  assert.ok([403, 404].includes(refused.status), `someone without edit rights cannot index (${refused.status})`);
  token = admin;
});

test('archive: project originals move to the archive verified, are still served, cannot be trashed, and come back', async () => {
  token = admin;
  const all = await (await api('/api/sync?since=0')).json();
  const clip = all.assets.find((a: any) => all.shoots.find((s: any) => s.id === a.shootId)?.projectId);
  assert.ok(clip, 'a clip in a project');
  const projectId = all.shoots.find((s: any) => s.id === clip.shootId).projectId;
  const lib = join(dir, 'library', clip.relPath), arc = join(dir, 'archive', clip.relPath);
  const bytes = readFileSync(lib).length;
  const wait = async () => {
    for (let i = 0; i < 100; i++) {
      const st = await (await api(`/api/projects/${projectId}/archive`)).json();
      if (st.job?.state !== 'running') return st;
      await sleep(100);
    }
    throw new Error('archive job did not finish');
  };
  assert.equal((await api(`/api/projects/${projectId}/archive`, { method: 'POST', json: { action: 'archive' } })).status, 202);
  const done = await wait();
  assert.equal(done.job.state, 'done', done.job.error);
  assert.equal(done.inLibrary, 0);
  assert.ok(!existsSync(lib) && existsSync(arc), 'the original moved to the archive');
  const synced = (await (await api('/api/sync?since=0')).json()).assets.find((a: any) => a.id === clip.id);
  assert.equal(synced.archived, true);
  const served = await api(`/api/assets/${clip.id}/original`);
  assert.equal(served.status, 200);
  assert.equal((await served.arrayBuffer()).byteLength, bytes, 'downloads come from the archive');
  assert.equal((await api(`/api/assets/${clip.id}`, { method: 'DELETE' })).status, 409, 'archived clips stay out of the Trash');

  assert.equal((await api(`/api/projects/${projectId}/archive`, { method: 'POST', json: { action: 'restore' } })).status, 202);
  const back = await wait();
  assert.equal(back.job.state, 'done', back.job.error);
  assert.equal(back.archived, 0);
  assert.ok(existsSync(lib) && !existsSync(arc), 'the original is back in the library');

  token = (await login('freelancer@example.com', freelancerPw)).token;
  assert.equal((await api(`/api/projects/${projectId}/archive`)).status, 403);
  token = admin;
});

