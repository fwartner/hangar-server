// Teams, clients, projects, rights, and the Trash.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { api, as, badPw, base, dir, login, newPw, use, viewerPw } from './setup.ts';

test('teams, clients, projects and who sees what', async () => {
  use(as.admin);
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
  use(mia.token);
  let view = await (await api('/api/sync?since=0')).json();
  assert.equal(view.shoots.length, 0);
  assert.equal(view.projects.length, 0);
  const cursor = view.seq;
  assert.equal((await api('/api/teams', { method: 'POST', json: { name: 'Nope' } })).status, 403);
  assert.equal((await api('/api/users')).status, 200);

  // join as viewer, shoot goes into the project → member gets a full copy with it
  use(as.admin);
  await api(`/api/teams/${team.id}/members/${member.user ? member.user.id : member.id}`, { method: 'PUT', json: { role: 'viewer' } });
  const beforeMove = (await (await api('/api/sync?since=0')).json()).seq;
  const moved = await (await api(`/api/shoots/${nov.id}`, { method: 'PATCH', json: { projectId: project.id, notes: 'Day 1' } })).json();
  const afterMove = await (await api(`/api/sync?since=${beforeMove}`)).json();
  assert.equal(afterMove.projects.find((p: any) => p.id === project.id)?.shootCount, 1, 'project totals sync after a move');
  assert.equal(moved.projectId, project.id);
  use(mia.token);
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
  use(as.admin);
  await api(`/api/teams/${team.id}/members/${mia.user.id}`, { method: 'PUT', json: { role: 'editor' } });
  use(mia.token);
  assert.equal((await api(`/api/assets/${clip.id}`, { method: 'PATCH', json: { rating: 2 } })).status, 200);
  use(as.admin);
  await api(`/api/teams/${team.id}/members/${mia.user.id}`, { method: 'PUT', json: { role: 'manager' } });
  use(mia.token);
  assert.equal((await (await api(`/api/projects/${project.id}`, { method: 'PATCH', json: { status: 'editing' } })).json()).status, 'editing');

  // own account: current password needed, then the temporary password is gone
  assert.equal((await api('/api/me', { method: 'PATCH', json: { password: newPw, currentPassword: badPw } })).status, 403);
  const updated = await (await api('/api/me', { method: 'PATCH', json: { email: 'mia@studio.example', password: newPw, currentPassword: viewerPw } })).json();
  assert.equal(updated.mustChangePassword, false);
  assert.equal((await login('mia@studio.example', newPw)).user.name, 'Mia');

  // admins: cannot delete themselves or the last admin; deactivating signs a user out
  use(as.admin);
  // Two-factor: setup, enable with a first code, sign-in asks for it, backup codes work once, disable needs the password.
  use(mia.token);
  const { code: totpCode } = await import('../../dist/auth/totp.js');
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
  use(as.admin);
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
  use(mia.token);
  assert.equal((await api('/api/admin/audit')).status, 403);
  use(as.admin);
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
  use(mia.token);
  assert.equal((await api('/api/sync?since=0')).status, 401);

  // deleting the project puts its shoots back into the Inbox
  use(as.admin);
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
  use(as.admin);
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
  use(edToken);
  assert.equal((await api(`/api/assets/${phone.id}`, { method: 'DELETE' })).status, 404); // Inbox of someone else
  assert.equal((await api(`/api/shoots/${oct.id}`, { method: 'DELETE' })).status, 403); // editor
  use(as.admin);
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
  use(edToken);
  assert.equal((await api(`/api/shoots/${oct.id}`, { method: 'DELETE' })).status, 204);
  trash = await (await api('/api/trash')).json(); // managers see what they deleted
  assert.equal(trash.length, 1);
  assert.equal(trash[0].kind, 'shoot');
  use(as.admin);
  all = await (await api('/api/sync?since=0')).json();
  assert.ok(!all.shoots.some((s: any) => s.id === oct.id));
  use(edToken);
  await api(`/api/trash/${trash[0].id}/restore`, { method: 'POST' });
  use(as.admin);
  all = await (await api('/api/sync?since=0')).json();
  assert.equal(all.shoots.find((s: any) => s.id === oct.id).projectId, project.id);

  // admin deletes a shoot and empties it from the Trash: files are gone for good
  const julFile = join(dir, 'library', all.assets.find((a: any) => a.shootId === jul.id).relPath);
  await api(`/api/shoots/${jul.id}`, { method: 'DELETE' });
  const entry = (await (await api('/api/trash')).json())[0];
  use(edToken);
  assert.equal((await api(`/api/trash/${entry.id}`, { method: 'DELETE' })).status, 403);
  use(as.admin);
  assert.equal((await api(`/api/trash/${entry.id}`, { method: 'DELETE' })).status, 204);
  assert.ok(!existsSync(julFile));
  assert.ok(!existsSync(join(dir, 'library', '.trash', entry.id)));
});
