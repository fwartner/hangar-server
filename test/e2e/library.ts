// Import from upload and watch folder, sync, streaming, shares, Resolve export, split, merge and rename.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { api, as, base, dir, login, ownerPw, sharePw, upload, use, waitForQueue } from './setup.ts';

test('admin from env, import from upload and watch folder, sync, stream, share, export to Resolve', async () => {
  assert.equal((await (await fetch(`${base}/api/health`)).json()).needsSetup, true); // fresh install: setup wizard pending
  const signedIn = await login('admin@example.com', ownerPw);
  assert.equal(signedIn.user.role, 'admin');
  assert.equal(signedIn.user.mustChangePassword, false);
  as.admin = signedIn.token; use(as.admin);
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
  use(as.admin);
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
  use(as.admin);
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
