// End to end for server settings: GET/PATCH /api/admin/settings, env locks, secret storage, test email over a fake
// SMTP server, invitation email, password policy and the first-run setup flow.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHmac, randomUUID } from 'node:crypto';
import pg from 'pg';
import { freshDatabase } from './pg.ts';

const dir = mkdtempSync(join(tmpdir(), 'hangar-settings-'));
const port = 19000 + Math.floor(Math.random() * 1000);
const base = `http://127.0.0.1:${port}`;
const ownerPw = randomUUID(), memberPw = randomUUID(), smtpPw = randomUUID();
let server: ChildProcess, smtp: Server, smtpPort = 0;
let db: Awaited<ReturnType<typeof freshDatabase>>;
let token = '';
const mails: { from: string; to: string; data: string }[] = [];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const api = async (path: string, init: RequestInit & { json?: unknown } = {}) => {
  const headers: Record<string, string> = { ...(init.headers as any) };
  if (token) headers.authorization = `Bearer ${token}`;
  if (init.json !== undefined) { headers['content-type'] = 'application/json'; init.body = JSON.stringify(init.json); }
  return fetch(base + path, { ...init, headers });
};
const json = async (path: string, init: RequestInit & { json?: unknown } = {}, status = 200) => {
  const r = await api(path, init), body = await r.json();
  assert.equal(r.status, status, `${init.method ?? 'GET'} ${path}: ${JSON.stringify(body)}`);
  return body;
};
const setting = (groups: any[], key: string) => groups.flatMap((g) => g.settings).find((s) => s.key === key);
/** Text part of a sent mail (plain or multipart/alternative), base64-decoded. */
const decoded = (m: { data: string }) => {
  const part = /Content-Type: text\/plain; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n([A-Za-z0-9+/=\r\n]+)/.exec(m.data);
  return Buffer.from((part?.[1] ?? m.data.split('\r\n\r\n')[1]).replace(/\r\n/g, ''), 'base64').toString();
};
async function mailTo(to: string) {
  for (let i = 0; i < 100; i++) { const m = mails.find((x) => x.to === to); if (m) return m; await sleep(50); }
  throw new Error(`no mail to ${to}`);
}

/** Just enough SMTP (no TLS, no auth) to receive what Hangar sends. */
function fakeSmtp() {
  return createServer((sock) => {
    let buf = '', inData = false, cur = { from: '', to: '', data: '' };
    sock.write('220 fake ESMTP\r\n');
    sock.on('data', (d) => {
      buf += d.toString();
      for (let i; (i = buf.indexOf('\r\n')) >= 0;) {
        const line = buf.slice(0, i); buf = buf.slice(i + 2);
        if (inData) {
          if (line === '.') { inData = false; mails.push(cur); cur = { from: '', to: '', data: '' }; sock.write('250 queued\r\n'); } else cur.data += line + '\r\n';
          continue;
        }
        const cmd = line.slice(0, 4).toUpperCase();
        if (cmd === 'EHLO') sock.write('250-fake\r\n250 8BITMIME\r\n');
        else if (cmd === 'MAIL') { cur.from = line.match(/<(.*)>/)![1]; sock.write('250 ok\r\n'); }
        else if (cmd === 'RCPT') { cur.to = line.match(/<(.*)>/)![1]; sock.write('250 ok\r\n'); }
        else if (cmd === 'DATA') { inData = true; sock.write('354 go\r\n'); }
        else if (cmd === 'QUIT') { sock.write('221 bye\r\n'); sock.end(); }
        else sock.write('502 no\r\n');
      }
    });
  });
}

before(async () => {
  smtp = fakeSmtp();
  await new Promise<void>((r) => smtp.listen(0, '127.0.0.1', r));
  smtpPort = (smtp.address() as any).port;
  db = await freshDatabase('hangar_settings');
  server = spawn(process.execPath, ['dist/main.js'], {
    env: { ...process.env, DATABASE_URL: db.url, PORT: String(port), HANGAR_DATA: join(dir, 'data'), HANGAR_LIBRARY: join(dir, 'library'),
      HANGAR_CACHE: join(dir, 'cache'), HANGAR_INGEST: join(dir, 'ingest'), HANGAR_ADMIN_EMAIL: 'admin@example.com', HANGAR_ADMIN_PASSWORD: ownerPw,
      HANGAR_TRASH_DAYS: '14', HANGAR_PUBLIC_URL: '', HANGAR_SECRET_KEY: '' },
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  for (let i = 0; i < 150; i++) { if (await fetch(`${base}/api/health`).then((r) => r.ok, () => false)) return; await sleep(100); }
  throw new Error('server did not start');
});
after(async () => {
  server?.kill();
  await new Promise((r) => server?.once('exit', r));
  smtp?.close();
  await db?.drop();
});

test('settings: GET grouped with sources, env locks, PATCH validation, secrets, test email, invites, password policy', async () => {
  assert.equal((await api('/api/admin/settings')).status, 401);
  token = (await json('/api/login', { method: 'POST', json: { email: 'admin@example.com', password: ownerPw } })).token;

  let { groups } = await json('/api/admin/settings');
  assert.deepEqual(groups.map((g: any) => g.id), ['workspace', 'storage', 'import', 'uploads', 'shares', 'security', 'team', 'email', 'integrations']);
  assert.deepEqual(setting(groups, 'storage.trashDays'), { ...setting(groups, 'storage.trashDays'), value: 14, source: 'environment', locked: true, env: 'HANGAR_TRASH_DAYS' });
  assert.equal(setting(groups, 'workspace.publicUrl').source, 'default', 'an empty env var does not lock');
  assert.deepEqual(setting(groups, 'workspace.name'), { ...setting(groups, 'workspace.name'), value: 'Hangar', source: 'default', locked: false });

  // All-or-nothing validation with per-key errors.
  const bad = await json('/api/admin/settings', { method: 'PATCH', json: { 'workspace.name': 'Nope', 'workspace.accentColor': 'red',
    'import.shootGapHours': -1, 'storage.trashDays': 5, 'setup.completed': true, 'no.such': 1 } }, 400);
  assert.deepEqual(Object.keys(bad.errors).sort(), ['import.shootGapHours', 'no.such', 'setup.completed', 'storage.trashDays', 'workspace.accentColor']);
  assert.match(bad.errors['storage.trashDays'], /HANGAR_TRASH_DAYS/);
  assert.equal(setting((await json('/api/admin/settings')).groups, 'workspace.name').value, 'Hangar', 'nothing written');

  ({ groups } = await json('/api/admin/settings', { method: 'PATCH', json: { 'workspace.name': 'Northlight Films', 'workspace.accentColor': '#3366FF',
    'workspace.publicUrl': 'https://hangar.example.com/', 'import.shootGapHours': 6, 'email.provider': 'smtp', 'email.smtpHost': '127.0.0.1',
    'email.smtpPort': smtpPort, 'email.smtpPassword': smtpPw, 'email.fromAddress': 'hangar@example.com', 'email.notifications': ['share.created'] } }));
  assert.equal(setting(groups, 'workspace.publicUrl').value, 'https://hangar.example.com');
  assert.equal(setting(groups, 'import.shootGapHours').source, 'database');
  assert.ok(setting(groups, 'import.shootGapHours').updatedBy);
  assert.deepEqual(setting(groups, 'email.smtpPassword').value, { set: true });
  const listed = await (await api('/api/admin/settings')).text();
  assert.ok(!listed.includes(smtpPw), 'secrets never leave the server');

  // Encrypted at rest; generated key file is private.
  const c = new pg.Client({ connectionString: db.url });
  await c.connect();
  const { rows } = await c.query(`SELECT value FROM settings WHERE key = 'email.smtpPassword'`);
  await c.end();
  assert.match(rows[0].value.enc, /^v1:/);
  assert.ok(!JSON.stringify(rows[0].value).includes(smtpPw));
  assert.equal(statSync(join(dir, 'data', 'secret.key')).mode & 0o777, 0o600);

  // Everyone signed in sees the branding; the change is live without a restart.
  const ws = await json('/api/workspace');
  assert.equal(ws.name, 'Northlight Films');
  assert.equal(ws.accentColor, '#3366FF');
  assert.equal((await (await fetch(`${base}/api/health`)).json()).name, 'Northlight Films');

  // Test email to the caller over SMTP.
  const sent = await json('/api/admin/settings/email/test', { method: 'POST' });
  assert.deepEqual(sent, { ok: true, to: 'admin@example.com', provider: 'smtp' });
  const testMail = await mailTo('admin@example.com');
  assert.equal(testMail.from, 'hangar@example.com');
  assert.match(testMail.data, /^From: Northlight Films <hangar@example.com>/m);
  assert.match(decoded(testMail), /This is a test from Northlight Films/);
  const log = await json('/api/admin/email-log');
  assert.equal(log[0].to, 'admin@example.com');
  assert.equal(log[0].template, 'test');
  assert.equal(log[0].status, 'sent');

  // Password policy from settings; new users get an invitation email.
  await json('/api/admin/settings', { method: 'PATCH', json: { 'security.passwordMinLength': 40 } });
  const short = await json('/api/users', { method: 'POST', json: { name: 'Mia', email: 'mia@example.com', password: memberPw } }, 400);
  assert.equal(short.error, 'Passwords need at least 40 characters');
  await json('/api/admin/settings', { method: 'PATCH', json: { 'security.passwordMinLength': null, 'workspace.emailLanguage': 'de' } });
  const mia = await json('/api/users', { method: 'POST', json: { name: 'Mia', email: 'mia@example.com', password: memberPw } });
  assert.equal(mia.role, 'member', 'team.defaultRole');
  assert.match(decoded(await mailTo('mia@example.com')), /https:\/\/hangar\.example\.com\/admin/);

  // Members can read the workspace but not the settings.
  const admin = token;
  token = (await json('/api/login', { method: 'POST', json: { email: 'mia@example.com', password: memberPw } })).token;
  assert.equal((await api('/api/admin/settings')).status, 403);
  assert.equal((await api('/api/admin/settings', { method: 'PATCH', json: { 'workspace.name': 'x' } })).status, 403);
  assert.equal((await api('/api/setup')).status, 403);
  assert.equal((await api('/api/admin/email-log')).status, 403);
  assert.equal((await api('/api/admin/jobs', { method: 'DELETE' })).status, 403);
  assert.equal((await json('/api/workspace')).name, 'Northlight Films');
  token = admin;

  // Client portal: a magic link by email, every sent delivery for the client, no hint who is a client.
  const team = await json('/api/teams', { method: 'POST', json: { name: 'Crew' } });
  const client = await json('/api/clients', { method: 'POST', json: { name: 'Port Authority', email: 'Jana@Port.example', teamId: team.id } });
  assert.equal(client.portal, false);
  assert.equal((await json(`/api/clients/${client.id}/portal-link`, { method: 'POST' }, 400)).error, 'Turn on the client portal first');
  assert.equal((await json('/api/clients/' + client.id, { method: 'PATCH', json: { portal: true } })).portal, true);
  const project = await json('/api/projects', { method: 'POST', json: { name: 'Harbour film', teamId: team.id, clientId: client.id } });
  const pc = new pg.Client({ connectionString: db.url }); await pc.connect();
  await pc.query(`INSERT INTO deliveries (id, project_id, title, token, status, sent_at, updated_at) VALUES ($1, $2, 'Image film, cut 3', 'portal-tok', 'approved', now(), now()),
    ($3, $2, 'Draft cut', 'draft-tok', 'draft', NULL, now())`, [randomUUID(), project.id, randomUUID()]);
  await pc.end();
  const form = (email: string) => fetch(base + '/p', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ email }) });
  const asked = await form('nobody@example.com');
  assert.equal(asked.status, 200);
  assert.match(await asked.text(), /If this address has access/);
  assert.equal((await form('jana@port.example')).status, 200);
  const portalMail = decoded(await mailTo('Jana@Port.example'));
  const link = /https:\/\/hangar\.example\.com\/p\/([\w-]+)/.exec(portalMail)!;
  assert.ok(link, portalMail);
  const view = await fetch(base + '/p/' + link[1]);
  assert.equal(view.status, 200);
  const body = await view.text();
  assert.match(body, /Deliveries for Port Authority/);
  assert.match(body, /href="\/d\/portal-tok"/);
  assert.match(body, /Approved/);
  assert.doesNotMatch(body, /Draft cut/, 'drafts stay hidden');
  assert.equal((await json(`/api/clients/${client.id}/portal-link`, { method: 'POST' })).to, 'Jana@Port.example');
  assert.equal((await fetch(base + '/p/not-a-token')).status, 404);
  await json('/api/clients/' + client.id, { method: 'PATCH', json: { portal: false } });
  assert.equal((await fetch(base + '/p/' + link[1])).status, 404, 'turning the portal off closes old links');

  // Clearing a secret and resetting a value to its default.
  ({ groups } = await json('/api/admin/settings', { method: 'PATCH', json: { 'email.smtpPassword': '', 'import.shootGapHours': null } }));
  assert.deepEqual(setting(groups, 'email.smtpPassword').value, { set: false });
  assert.deepEqual([setting(groups, 'import.shootGapHours').value, setting(groups, 'import.shootGapHours').source], [3, 'default']);
  assert.equal((await api('/api/admin/settings', { method: 'PATCH', json: {} })).status, 400);
});

test('setup flow: needsSetup until the wizard is completed', async () => {
  assert.equal((await (await fetch(`${base}/api/health`)).json()).needsSetup, true);
  let s = await json('/api/setup');
  assert.equal(s.needsSetup, true);
  assert.equal(s.step, 'workspace');
  assert.deepEqual(s.steps, ['workspace', 'storage', 'email', 'team', 'done']);
  for (const k of ['library', 'cache', 'ingest']) assert.equal(s.checks[k].ok, true, k);
  assert.equal(s.checks.database.ok, true);
  assert.match(s.checks.database.version, /PostgreSQL/);

  await json('/api/setup', { method: 'POST', json: { step: 'bogus' } }, 400);
  s = await json('/api/setup', { method: 'POST', json: { step: 'storage' } });
  assert.equal(s.step, 'storage');
  assert.equal((await json('/api/setup')).step, 'storage', 'step is remembered');
  s = await json('/api/setup', { method: 'POST', json: { completed: true } });
  assert.deepEqual([s.needsSetup, s.step], [false, 'done']);
  assert.equal((await (await fetch(`${base}/api/health`)).json()).needsSetup, false);
});

test('push: /api/me/push is 404 until a Pushee key is set, then a stable external id with its identity hash', async () => {
  assert.equal((await api('/api/me/push')).status, 404);
  await json('/api/admin/settings', { method: 'PATCH', json: { 'integrations.pusheeRestKey': 'sk_test', 'integrations.pusheeIdentitySecret': 'idsecret' } });
  const me = await json('/api/me'), a = await json('/api/me/push'), b = await json('/api/me/push');
  assert.match(a.externalId, new RegExp(`^hangar:[0-9a-f]{12}:${me.user.id}$`));
  assert.deepEqual(a, b, 'stable');
  assert.equal(a.identityHash, createHmac('sha256', 'idsecret').update(a.externalId).digest('hex'));
  await json('/api/admin/settings', { method: 'PATCH', json: { 'integrations.pusheeRestKey': '', 'integrations.pusheeIdentitySecret': '' } });
  assert.equal((await api('/api/me/push')).status, 404, 'off again');
});
