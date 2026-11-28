// Settings registry, env precedence, secret encryption/redaction and the mail builders (no server, no database).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { REGISTRY, KEYS, GROUPS, def, validate, fromEnv, effective, describe } from '../dist/settings/registry.js';
import { secretKey, encrypt, decrypt } from '../dist/settings/secrets.js';
import { buildMessage, sendPostmark } from '../dist/email/mailer.js';

test('registry: every entry is complete and its default passes its own validation', () => {
  const groups = new Set(GROUPS.map((g) => g.id));
  for (const k of KEYS) {
    const d = def(k);
    assert.ok(groups.has(d.group), `${k} group`);
    assert.ok(d.label && d.description, `${k} label/description`);
    assert.deepEqual(validate(d, d.default), { value: d.default }, `${k} default`);
  }
  assert.equal(def('email.postmarkToken').secret, true);
  assert.equal(def('email.smtpPassword').secret, true);
});

test('registry: validation rejects bad values with a message and normalizes good ones', () => {
  const err = (k: string, v: unknown) => 'error' in validate(def(k as any), v);
  assert.ok(err('workspace.accentColor', 'red'));
  assert.ok(err('import.shootGapHours', -1));
  assert.ok(err('import.concurrency', 1.5));
  assert.ok(err('email.provider', 'sendgrid'));
  assert.ok(err('email.notifications', ['share.created', 'nope']));
  assert.ok(err('shares.requirePassword', 'yes'));
  assert.ok(err('workspace.publicUrl', 'hangar.local'));
  assert.ok(err('email.fromAddress', 'not-an-email'));
  assert.deepEqual(validate(def('workspace.publicUrl'), ' https://hangar.example.com/ '), { value: 'https://hangar.example.com' });
  assert.deepEqual(validate(def('import.shootGapKm'), '2.5'), { value: 2.5 });
  assert.deepEqual(validate(def('email.notifications'), ['trash.deleted', 'trash.deleted']), { value: ['trash.deleted'] });
  assert.deepEqual(validate(def('workspace.publicUrl'), ''), { value: '' }, 'empty clears an optional value');
});

test('env precedence: env beats database beats default; empty env counts as unset; bad env fails loudly', () => {
  const env = { HANGAR_TRASH_DAYS: '14', HANGAR_SHOOT_GAP_HOURS: '', HANGAR_MCP: 'true' };
  assert.equal(fromEnv('storage.trashDays', env), 14);
  assert.equal(fromEnv('import.shootGapHours', env), undefined);
  assert.equal(fromEnv('integrations.mcpEnabled', env), true);
  assert.equal(fromEnv('workspace.name', env), undefined, 'no env var for this one');
  assert.throws(() => fromEnv('storage.trashDays', { HANGAR_TRASH_DAYS: 'soon' }), /HANGAR_TRASH_DAYS/);

  const envMap = new Map<any, unknown>([['storage.trashDays', 14]]);
  const db = new Map<any, any>([['storage.trashDays', { value: 60 }], ['import.shootGapHours', { value: 6 }]]);
  assert.deepEqual(effective('storage.trashDays', envMap, db), { value: 14, source: 'environment' });
  assert.deepEqual(effective('import.shootGapHours', envMap, db), { value: 6, source: 'database' });
  assert.deepEqual(effective('import.shootGapKm', envMap, db), { value: REGISTRY['import.shootGapKm'].default, source: 'default' });
});

test('describe: grouped, env values locked, secrets only as { set }, setup keys hidden', () => {
  const secret = randomUUID();
  const out = describe(new Map<any, unknown>([['storage.trashDays', 14]]), new Map<any, any>([['email.smtpPassword', { value: secret, updatedBy: 'u1' }]]));
  assert.ok(!JSON.stringify(out).includes(secret));
  const all = out.flatMap((g: any) => g.settings);
  const pw = all.find((s: any) => s.key === 'email.smtpPassword');
  assert.deepEqual(pw.value, { set: true });
  assert.equal(pw.source, 'database');
  assert.equal(pw.updatedBy, 'u1');
  assert.deepEqual(all.find((s: any) => s.key === 'email.postmarkToken').value, { set: false });
  const trash = all.find((s: any) => s.key === 'storage.trashDays');
  assert.equal(trash.locked, true);
  assert.equal(trash.env, 'HANGAR_TRASH_DAYS');
  assert.ok(!all.some((s: any) => s.key.startsWith('setup.')));
  assert.ok(!out.some((g: any) => g.id === 'setup'));
});

test('secrets: AES-256-GCM round trip, tamper detection, generated key file is 0600 and stable', () => {
  const dir = mkdtempSync(join(tmpdir(), 'hangar-key-'));
  const key = secretKey(dir, {});
  assert.equal(key.length, 32);
  assert.equal(statSync(join(dir, 'secret.key')).mode & 0o777, 0o600);
  assert.deepEqual(secretKey(dir, {}), key);
  const plain = randomUUID(), sealed = encrypt(key, plain);
  assert.ok(!sealed.includes(plain));
  assert.notEqual(encrypt(key, plain), sealed, 'random IV');
  assert.equal(decrypt(key, sealed), plain);
  const [v, iv, tag, body] = sealed.split(':');
  assert.throws(() => decrypt(key, [v, iv, tag, Buffer.from('x' + body).toString('base64')].join(':')));
  assert.throws(() => decrypt(secretKey(dir, { HANGAR_SECRET_KEY: randomUUID() }), sealed));
  assert.equal(secretKey(dir, { HANGAR_SECRET_KEY: 'k' }).length, 32);
});

test('mail: message headers are encoded, Postmark gets the token header and errors surface', async () => {
  const msg = buildMessage({ address: 'hangar@example.com', name: 'Studio Ö' }, { to: 'a@example.com', subject: 'Grüße\r\nBcc: x@evil', text: 'Hi\n.\nthere' });
  assert.match(msg, /^From: =\?UTF-8\?B\?.+\?= <hangar@example.com>\r\n/);
  assert.ok(!/\r\nBcc:/.test(msg), 'no header injection');
  assert.equal(Buffer.from(msg.split('\r\n\r\n')[1].replace(/\r\n/g, ''), 'base64').toString(), 'Hi\r\n.\r\nthere');

  const token = randomUUID();
  let seen: any;
  await sendPostmark(token, { address: 'hangar@example.com', name: 'Hangar' }, { to: 'a@example.com', subject: 'S', text: 'T' },
    (async (url: string, init: any) => { seen = { url, init }; return new Response('{"ErrorCode":0}', { status: 200 }); }) as any);
  assert.equal(seen.url, 'https://api.postmarkapp.com/email');
  assert.equal(seen.init.headers['x-postmark-server-token'], token);
  assert.deepEqual(JSON.parse(seen.init.body), { From: 'Hangar <hangar@example.com>', To: 'a@example.com', Subject: 'S', TextBody: 'T', MessageStream: 'outbound' });
  await assert.rejects(sendPostmark(token, { address: 'h@example.com', name: '' }, { to: 'a@example.com', subject: 'S', text: 'T' },
    (async () => new Response('{"ErrorCode":10,"Message":"Bad or missing Server API token."}', { status: 401 })) as any), /Postmark: Bad or missing/);
});
