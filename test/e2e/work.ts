// Search and comments, deliveries, the task board, the schedule and the import queue.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { api, as, base, db, login, use, viewerPw, waitForQueue } from './setup.ts';

test('search, frame-accurate comments with mentions, activity feed and who sees what', async () => {
  use(as.admin);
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

  use((await login('jonas@example.com', jonasPw)).token);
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
  use((await login('lena@example.com', lenaPw)).token);
  assert.equal((await api(`/api/assets/${clip.id}/comments`)).status, 404);
  const none = await (await api('/api/search?q=dji')).json();
  assert.equal(none.clips.length + none.shoots.length, 0);
  assert.equal((await (await api('/api/activity')).json()).items.length, 0);

  use(as.admin);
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
  use(as.admin);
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
  use(as.admin);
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
  use((await login('vera@example.com', viewerPw)).token);
  assert.equal((await (await api('/api/tasks?projectId=' + shoot.projectId)).json()).length, 3);
  assert.equal((await api('/api/tasks/' + t2.id, { method: 'PATCH', json: { status: 'done' } })).status, 403);
  use(as.admin);
  assert.equal((await api('/api/tasks/' + t2.id, { method: 'DELETE' })).status, 204);
});

test('schedule: shoot days with call sheets, validation, crew and gear conflicts, activity, rights', async () => {
  use(as.admin);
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
  use((await login('olga@example.com', pw)).token);
  assert.equal((await (await api('/api/schedule')).json()).length, 0);
  assert.equal((await api('/api/schedule/' + day1.id)).status, 404);
  use(as.admin);
  assert.equal((await api('/api/schedule/' + day2.id, { method: 'DELETE' })).status, 204);
});

test('import queue: retry failed jobs, clear finished ones', async () => {
  use(as.admin);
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
