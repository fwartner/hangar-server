// Custom roles, live review, checksums, viewing LUTs, review markers, the speech and picture index, the archive.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { api, as, base, dir, freelancerPw, login, sleep, upload, use } from './setup.ts';

test('custom roles: permission sets per team, the apps see the base role, deleting falls back', async () => {
  use(as.admin);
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

  use((await login('freelancer@example.com', freelancerPw)).token);
  const meNow = await (await api('/api/me')).json();
  assert.deepEqual(meNow.teams[0].perms, ['footage.edit', 'resolve.export']);
  assert.equal((await api('/api/assets/' + asset.id, { method: 'PATCH', json: { rating: 4 } })).status, 200, 'footage.edit');
  assert.equal((await api('/api/shares', { method: 'POST', json: { shootId: shoot.id } })).status, 403, 'no shares.create');
  assert.equal((await api('/api/tasks', { method: 'POST', json: { projectId: project.id, title: 'Grade' } })).status, 403, 'no work.edit');
  assert.equal((await api(`/api/shoots/${shoot.id}/manifest`)).status, 200, 'resolve.export');
  assert.equal((await api('/api/roles', { method: 'POST', json: { name: 'Mine' } })).status, 403, 'admins make roles');

  use(as.admin);
  assert.equal((await api('/api/roles/' + role.id, { method: 'PATCH', json: { perms: ['footage.edit', 'shares.create'] } })).status, 200);
  assert.equal((await (await api('/api/roles')).json()).roles.find((r: any) => r.id === role.id).people, 1);
  use((await login('freelancer@example.com', freelancerPw)).token);
  assert.equal((await api('/api/shares', { method: 'POST', json: { shootId: shoot.id } })).status, 200, 'changes apply at once');
  assert.equal((await api(`/api/shoots/${shoot.id}/manifest`)).status, 403);

  use(as.admin);
  assert.equal((await api('/api/roles/' + role.id, { method: 'DELETE' })).status, 204);
  use((await login('freelancer@example.com', freelancerPw)).token);
  assert.equal((await api('/api/tasks', { method: 'POST', json: { projectId: project.id, title: 'Grade' } })).status, 200, 'back to editor');
  use(as.admin);
});

test('live review: one leads, others follow over SSE, a second leader is refused', async () => {
  use(as.admin);
  const all = await (await api('/api/sync?since=0')).json();
  const shoot = all.shoots.find((x: any) => x.projectId === all.projects.find((p: any) => p.name === 'Night timelapse').id);
  const lena = (await login('freelancer@example.com', freelancerPw)).token;
  const clip = 'clip-1';
  assert.deepEqual(await (await api('/api/presence/live', { method: 'POST', json: { shootId: shoot.id, clipId: clip, t: 3, playing: false } })).json(), { followers: 0 });

  use(lena);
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

  use(as.admin);
  assert.deepEqual(await (await api('/api/presence/live', { method: 'POST', json: { shootId: shoot.id, clipId: clip, t: 10.5, playing: true } })).json(), { followers: 1 });
  const moved = await next();
  assert.deepEqual([moved.t, moved.playing, moved.clipId], [10.5, true, clip]);
  use(lena);
  assert.equal((await api('/api/presence/live?shootId=' + shoot.id, { method: 'DELETE' })).status, 204);
  use(as.admin);
  assert.equal((await (await api('/api/presence/live?shootId=' + shoot.id)).json()).live.t, 10.5, 'only the leader ends it');
  assert.equal((await api('/api/presence/live?shootId=' + shoot.id, { method: 'DELETE' })).status, 204);
  assert.equal(await next(), null, 'followers hear the end');
  ctl.abort();
  assert.equal((await (await api('/api/presence/live?shootId=' + shoot.id)).json()).live, null);
});

test('a finished upload with a checksum is verified, a wrong checksum is refused', async () => {
  use(as.admin);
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
  use(as.admin);
  const cube = 'LUT_3D_SIZE 2\n' + Array.from({ length: 8 }, (_, i) => `${i & 1} ${(i >> 1) & 1} ${(i >> 2) & 1}`).join('\n') + '\n';
  const put = await api('/api/luts/' + encodeURIComponent('S-Log3') + '?name=FX3-709.cube', { method: 'PUT', body: cube, headers: { 'content-type': 'text/plain' } });
  assert.deepEqual(await put.json(), { profile: 'S-Log3', name: 'FX3-709.cube', size: 2 });
  const bad = await api('/api/luts/HLG', { method: 'PUT', body: 'LUT_3D_SIZE 2\n0 0 0\n', headers: { 'content-type': 'text/plain' } });
  assert.equal(bad.status, 400);
  assert.match((await bad.json()).error, /has 8 rows/);
  use((await login('freelancer@example.com', freelancerPw)).token);
  assert.deepEqual((await (await api('/api/luts')).json()).map((l: any) => [l.profile, l.size]), [['S-Log3', 2]]);
  assert.equal(await (await api('/api/luts/S-Log3')).text(), cube);
  assert.equal((await api('/api/luts/S-Log3', { method: 'PUT', body: cube, headers: { 'content-type': 'text/plain' } })).status, 403);
  assert.equal((await api('/api/luts/S-Log3', { method: 'DELETE' })).status, 403);
  use(as.admin);
  assert.equal((await api('/api/luts/S-Log3', { method: 'DELETE' })).status, 204);
  assert.equal((await api('/api/luts/S-Log3')).status, 404);
});

test('review notes at a moment come into Resolve as markers; resolved ones and comments=0 stay out', async () => {
  use(as.admin);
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
  use(as.admin);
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

  use((await login('freelancer@example.com', freelancerPw)).token);
  const refused = await api(`/api/assets/${clip.id}/analysis`, { method: 'PUT', json: { engine: 'x', transcript: [] } });
  assert.ok([403, 404].includes(refused.status), `someone without edit rights cannot index (${refused.status})`);
  use(as.admin);
});

test('archive: project originals move to the archive verified, are still served, cannot be trashed, and come back', async () => {
  use(as.admin);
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

  use((await login('freelancer@example.com', freelancerPw)).token);
  assert.equal((await api(`/api/projects/${projectId}/archive`)).status, 403);
  use(as.admin);
});
