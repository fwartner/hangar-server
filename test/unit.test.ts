import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { parseMeta, djiModel, djiColorMode, pickPreview, parseSonyXml, iso6709, srtGps, frameRate } from '../dist/import/probe.js';
import { findShoot, shootFolder, cameraFolder, safeName, km } from '../dist/import/organize.js';
import { buildFcpxml, frameDuration } from '../dist/resolve/fcpxml.js';
import { moveOriginal } from '../dist/archive/archive.module.js';
import { checkCube } from '../dist/luts/luts.module.js';
import { cleanSegments, cleanLabels, moments } from '../dist/analysis/analysis.module.js';

const mtime = new Date('2026-01-01T00:00:00Z');

test('DJI clip: model from encoder tag, rotation swaps size', () => {
  const m = parseMeta({
    streams: [{ codec_type: 'video', codec_name: 'hevc', width: 3384, height: 6016, r_frame_rate: '30000/1001', pix_fmt: 'yuv420p10le',
      color_transfer: 'bt709', side_data_list: [{ rotation: -90 }] }],
    format: { duration: '25.19', tags: { encoder: 'DJI Mavic4 Pro L3B', creation_time: '2026-11-05T15:29:12.000000Z' } },
  }, { fileName: 'DJI_20261105162912_0830_D.MP4', mtime });
  assert.equal(m.make, 'DJI');
  assert.equal(m.model, 'Mavic 4 Pro');
  assert.equal(m.width, 6016);
  assert.equal(m.height, 3384);
  assert.equal(m.fps, 29.97);
  assert.equal(m.bitDepth, 10);
  assert.equal(m.colorProfile, 'Rec.709');
  assert.equal(m.capturedAt, '2026-11-05T15:29:12.000Z');
  assert.equal(m.duration, 25.19);
});

test('DJI clip: D-Log M from the djmd protobuf track beats the stream tag', () => {
  // protobuf by hand: field 2 bytes / varint, plus float and double fields that must be skipped
  const varint = (n: number) => { const out = []; do { out.push((n & 0x7f) | (n > 0x7f ? 0x80 : 0)); n >>>= 7; } while (n); return out; };
  const bytes = (f: number, b: Buffer) => Buffer.from([...varint(f * 8 + 2), ...varint(b.length), ...b]);
  const num = (f: number, n: number) => Buffer.from([...varint(f * 8), ...varint(n)]);
  const f32 = (f: number) => Buffer.from([...varint(f * 8 + 5), 0, 0, 0x48, 0x44]);
  const f64 = (f: number) => Buffer.from([...varint(f * 8 + 1), 0, 0, 0, 0, 0, 0, 0xf0, 0x3f]);
  const header = bytes(1, bytes(1, Buffer.concat([bytes(1, Buffer.from('dvtm_Mavic4.proto')), num(9, 102501400)])));
  const video = bytes(3, Buffer.concat([num(1, 6016), num(2, 3384), f32(3), num(5, 10)]));
  const frame = bytes(3, bytes(2, Buffer.concat([f32(9), f64(11)])));
  const packet = (mode?: number) => Buffer.concat([header,
    bytes(2, Buffer.concat([bytes(1, Buffer.from('video')), video, ...(mode === undefined ? [] : [bytes(4, num(1, mode))])])), frame]);

  assert.equal(djiColorMode(packet(19)), 'D-Log M');
  assert.equal(djiColorMode(packet(2)), 'D-Log');
  assert.equal(djiColorMode(packet(9)), 'HLG');
  assert.equal(djiColorMode(packet()), null, 'Normal: no colour mode written');
  assert.equal(djiColorMode(packet(12)), null, 'picture styles fall back to the stream tags');
  assert.equal(djiColorMode(Buffer.from([0x12, 0xff])), null, 'truncated');
  assert.equal(djiColorMode(Buffer.alloc(0)), null);

  const probe = { streams: [{ codec_type: 'video', codec_name: 'hevc', width: 3840, height: 2160, pix_fmt: 'yuv420p10le', color_transfer: 'bt709' }],
    format: { tags: { encoder: 'DJI Mavic4 Pro L3B' } } };
  assert.equal(parseMeta(probe, { fileName: 'DJI_0001.MP4', mtime, djmd: packet(19) }).colorProfile, 'D-Log M');
  assert.equal(parseMeta(probe, { fileName: 'DJI_0001.MP4', mtime, djmd: packet() }).colorProfile, 'Rec.709');
});

test('RAW photos: the biggest embedded JPEG wins, orientation turns it upright', () => {
  const bin = (n: number) => `(Binary data ${n} bytes, use -b option to extract)`;
  assert.deepEqual(pickPreview({ PreviewImage: bin(1_800_000), ThumbnailImage: bin(9000), JpgFromRaw: bin(4_200_000), Orientation: 1 }),
    { tag: 'JpgFromRaw', filter: '' });
  assert.deepEqual(pickPreview({ PreviewImage: bin(1_800_000), Orientation: 6 }), { tag: 'PreviewImage', filter: 'transpose=1,' });
  assert.equal(pickPreview({ ThumbnailImage: bin(9000), Orientation: 8 }).filter, 'transpose=2,');
  assert.equal(pickPreview({ OtherImage: bin(500_000), Orientation: 3 }).filter, 'hflip,vflip,');
  assert.deepEqual(pickPreview({ Orientation: 1 }), { tag: null, filter: '' }, 'no preview: ffmpeg gets the file itself');
});

test('iPhone clip: Apple tags, local creation date and ISO 6709 location', () => {
  const m = parseMeta({
    streams: [{ codec_type: 'video', codec_name: 'hevc', width: 3840, height: 2160, r_frame_rate: '60/1', color_transfer: 'arib-std-b67' }],
    format: { duration: '9.5', tags: { 'com.apple.quicktime.make': 'Apple', 'com.apple.quicktime.model': 'iPhone 17 Pro',
      'com.apple.quicktime.creationdate': '2026-11-05T16:28:01+0100', 'com.apple.quicktime.location.ISO6709': '+53.5626+010.0134+012.000/' } },
  }, { fileName: 'IMG_8018.MOV', mtime });
  assert.equal(m.model, 'iPhone 17 Pro');
  assert.equal(m.colorProfile, 'HLG');
  assert.equal(m.capturedAt, '2026-11-05T15:28:01.000Z');
  assert.deepEqual(m.gps, { lat: 53.5626, lon: 10.0134 });
});

test('Sony clip: camera and gamma from the M01.XML sidecar', () => {
  const xml = `<NonRealTimeMeta><Device manufacturer="Sony" modelName="ILME-FX3" serialNo="1"/>
    <AcquisitionRecord><Group name="CameraUnitMetadataSet"><Item name="CaptureGammaEquation" value="s-log3-cine"/></Group></AcquisitionRecord></NonRealTimeMeta>`;
  const m = parseMeta({ streams: [{ codec_type: 'video', codec_name: 'h264', width: 3840, height: 2160, r_frame_rate: '25/1' }], format: {} },
    { fileName: 'C0003.MP4', mtime, sonyXml: xml });
  assert.equal(m.make, 'Sony');
  assert.equal(m.model, 'ILME-FX3');
  assert.equal(m.colorProfile, 'S-Log3');
  assert.equal(m.capturedAt, mtime.toISOString()); // no date in file → mtime
  assert.deepEqual(parseSonyXml('<x/>'), null);
});

test('small parsers', () => {
  assert.equal(djiModel('DJI Mini 4 Pro'), 'Mini 4 Pro');
  assert.equal(djiModel('DJI Avata2'), 'Avata 2');
  assert.deepEqual(iso6709('-33.86+151.21/'), { lat: -33.86, lon: 151.21 });
  assert.deepEqual(srtGps('[iso : 100] [latitude: 53.5601] [longitude: 10.0102]'), { lat: 53.5601, lon: 10.0102 });
  assert.equal(srtGps('[latitude: 0.0] [longitude: 0.0]'), null);
  assert.equal(frameRate('24000/1001'), 23.976);
  assert.equal(frameRate('0/0'), null);
});

test('shoot grouping by time gap and distance', () => {
  const shoots = [
    { id: 'a', startAt: '2026-11-05T15:00:00Z', endAt: '2026-11-05T16:00:00Z', lat: 53.56, lon: 10.01 },
    { id: 'b', startAt: '2026-11-06T08:00:00Z', endAt: '2026-11-06T09:00:00Z', lat: null, lon: null },
  ];
  assert.equal(findShoot(shoots, '2026-11-05T17:30:00Z', null, 3, 5)?.id, 'a');
  assert.equal(findShoot(shoots, '2026-11-05T20:00:00Z', null, 3, 5), null); // 4 h after end
  assert.equal(findShoot(shoots, '2026-11-05T16:30:00Z', { lat: 48.14, lon: 11.58 }, 3, 5), null); // Munich, same time
  assert.equal(findShoot(shoots, '2026-11-05T16:30:00Z', { lat: 53.57, lon: 10.02 }, 3, 5)?.id, 'a');
  assert.equal(findShoot(shoots, '2026-11-06T07:00:00Z', { lat: 1, lon: 1 }, 3, 5)?.id, 'b'); // shoot without GPS accepts any
  assert.ok(Math.abs(km({ lat: 53.55, lon: 9.99 }, { lat: 48.14, lon: 11.58 }) - 612) < 5);
});

test('folder names are safe and stable', () => {
  assert.equal(shootFolder('2026-11-05T15:29:12.000Z', 'Alster: sunset/2'), '2026/2026-11-05 Alster- sunset-2');
  assert.equal(cameraFolder('Apple', 'iPhone 17 Pro'), 'Apple iPhone 17 Pro');
  assert.equal(cameraFolder('Sony', 'Sony FX3'), 'Sony FX3');
  assert.equal(safeName('   '), 'Untitled');
});

test('FCPXML: frame rates and presets', () => {
  assert.deepEqual(frameDuration(29.97), [1001, 30000]);
  assert.deepEqual(frameDuration(25), [1, 25]);
  assert.deepEqual(frameDuration(23.976), [1001, 24000]);
  const clip = (id: string, roll: string, at: string, rating = 0) => ({ id, fileName: `${id}.MP4`, path: `2026/${id}.MP4`, capturedAt: at,
    duration: 10, width: 3840, height: 2160, fps: 25, roll, camera: roll === 'A' ? 'Sony FX3' : 'DJI Mavic 4 Pro', rating, rejected: false,
    markers: [{ t: 2, label: 'reveal & go' }], notes: '', kind: 'video' });
  const clips = [clip('c1', 'A', '2026-11-05T15:00:00Z', 4), clip('c2', 'B', '2026-11-05T15:00:05Z'), clip('c3', 'A', '2026-11-05T15:01:00Z', 2)];
  const stacked = buildFcpxml({ name: 'Alster <sunset>', root: '/Volumes/RAID/Hangar', clips, preset: 'stacked', minRating: 0 });
  assert.match(stacked, /<fcpxml version="1.10">/);
  assert.match(stacked, /frameDuration="1\/25s" width="3840" height="2160"/);
  assert.match(stacked, /lane="2" offset="125\/25s"/); // B starts 5 s after A
  assert.match(stacked, /ref="a1" name="c1.MP4" lane="1" offset="0s"/); // first clip at the very start
  assert.match(buildFcpxml({ name: 'C', root: '/x', clips, preset: 'chronological', minRating: 0 }), /ref="a1" name="c1.MP4" offset="0s"/);
  assert.match(stacked, /file:\/\/\/Volumes\/RAID\/Hangar\/2026\/c1\.MP4/);
  assert.match(stacked, /Alster &lt;sunset&gt;/);
  assert.match(stacked, /value="reveal &amp; go"/);
  const selects = buildFcpxml({ name: 'S', root: '/x', clips, preset: 'selects', minRating: 0 });
  assert.ok(selects.indexOf('ref="a1"') < selects.indexOf('ref="a3"'));
  assert.doesNotMatch(selects, /ref="a2"/); // unrated clip left out
  const per = buildFcpxml({ name: 'P', root: '/x', clips, preset: 'percamera', minRating: 0 });
  assert.equal(per.match(/<project /g)?.length, 2);
  const filtered = buildFcpxml({ name: 'F', root: '/x', clips, preset: 'chronological', minRating: 3 });
  assert.equal(filtered.match(/<asset id=/g)?.length, 1);
});

test('first start creates an admin; a generated password must be changed', async () => {
  const { freshDatabase } = await import('./pg.ts');
  const { PrismaClient } = await import('../dist/generated/prisma/client.js');
  const { PrismaPg } = await import('@prisma/adapter-pg');
  const { ensureAdmin } = await import('../dist/auth/ensure-admin.js');
  const { checkPassword } = await import('../dist/auth/passwords.js');
  const { mkdtempSync, readFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const data = mkdtempSync(join(tmpdir(), 'hangar-admin-'));
  const resetPw = crypto.randomUUID();
  const pg = await freshDatabase('hangar_unit');
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: pg.url }) });
  const log = console.log; console.log = () => {};
  try {
    await ensureAdmin(db, { adminEmail: 'boss@example.com', adminPassword: '', adminReset: false, data } as any);
    const u = (await db.user.findFirst())!;
    assert.equal(u.role, 'admin');
    assert.equal(u.mustChange, true);
    const pw = readFileSync(join(data, 'initial-admin.txt'), 'utf8').match(/password: (\S+)/)![1];
    assert.ok(checkPassword(pw, u.pass));
    await ensureAdmin(db, { adminEmail: 'boss@example.com', adminPassword: '', adminReset: false, data } as any); // second start: untouched
    assert.equal(await db.user.count(), 1);
    await ensureAdmin(db, { adminEmail: 'boss@example.com', adminPassword: resetPw, adminReset: true, data } as any);
    const after = (await db.user.findFirst())!;
    assert.ok(checkPassword(resetPw, after.pass));
    assert.equal(after.mustChange, false);
  } finally {
    console.log = log;
    await db.$disconnect();
    await pg.drop();
  }
});

test('notification prefs: defaults, validation, quiet hours across midnight, one digest a day', async () => {
  const { prefsOf, mergePrefs, isQuiet, wantsNow, digestDue } = await import('../dist/email/prefs.js');
  const d = prefsOf({});
  assert.ok(d.email.includes('comment.mention'), 'every email is on by default');
  assert.deepEqual(d.digest, []);
  assert.throws(() => mergePrefs({}, { email: ['nope'] }), /Unknown/);
  assert.throws(() => mergePrefs({}, { quietFrom: '25:00' }), /07:30/);
  const p = mergePrefs({}, { email: ['task.assigned'], digest: ['clients'], digestAt: '08:00', quietFrom: '20:00', quietTo: '07:00' });
  const at = (h: number, m = 0) => new Date(2026, 10, 28, h, m);
  assert.equal(isQuiet(p, at(21)), true);
  assert.equal(isQuiet(p, at(6, 59)), true);
  assert.equal(isQuiet(p, at(7)), false);
  assert.equal(wantsNow(p, 'task.assigned', at(12)), true);
  assert.equal(wantsNow(p, 'comment.mention', at(12)), false, 'turned off');
  assert.equal(wantsNow(p, 'task.assigned', at(22)), false, 'held during quiet hours');
  assert.equal(digestDue(p, at(8, 10)), true);
  assert.equal(digestDue(p, at(9)), false, 'only in its hour');
  assert.equal(digestDue({ ...p, lastDigestAt: at(8, 0).toISOString() }, at(8, 50)), false, 'once a day');
});

test('totp: RFC 6238 vector, base32 round trip, drift window', async () => {
  const { code, verify, base32, unbase32 } = await import('../dist/auth/totp.js');
  const secret = base32(Buffer.from('12345678901234567890'));
  assert.equal(secret, 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  assert.equal(unbase32(secret).toString(), '12345678901234567890');
  assert.equal(code(secret, 59_000, 8), '94287082');
  assert.equal(code(secret, 1_111_111_109_000, 8), '07081804');
  const now = 1_800_000_000_000;
  assert.ok(verify(secret, code(secret, now - 30_000), now), 'one step late still works');
  assert.ok(!verify(secret, code(secret, now - 90_000), now), 'three steps late does not');
  assert.ok(!verify(secret, 'abcdef', now));
});

test('FCPXML: in and out points trim the clip and move it in the real-time layout', () => {
  const c = { id: 'c1', fileName: 'c1.MP4', path: 'c1.MP4', capturedAt: '2026-11-05T15:00:00Z', duration: 10, width: 3840, height: 2160, fps: 25, roll: 'A',
    camera: 'Sony FX3', rating: 3, rejected: false, markers: [], notes: '', kind: 'video', inPoint: 2, outPoint: 6 };
  const seq = buildFcpxml({ name: 'T', root: '/r', clips: [c], preset: 'chronological', minRating: 0 });
  assert.match(seq, /offset="0s" start="50\/25s" duration="100\/25s"/, 'only seconds 2 to 6 are used');
  const stacked = buildFcpxml({ name: 'T', root: '/r', clips: [c], preset: 'stacked', minRating: 0 });
  assert.match(stacked, /lane="1" offset="50\/25s" start="50\/25s"/, 'stays at its real time of day');
});

test('web app: page.js, app.js, work.js and tool.js compile, and the page has no inline script', () => {
  assert.doesNotMatch(readFileSync('src/admin/admin.html', 'utf8'), /<script>/);
  for (const name of ['page.js', 'app.js', 'work.js', 'tool.js']) {
    assert.doesNotThrow(() => new vm.Script(readFileSync(`src/admin/${name}`, 'utf8'), { filename: name }), name);
  }
});

test('speech and picture index: input is cleaned, moments match words earliest first', () => {
  assert.deepEqual(cleanSegments([{ t: 1.234, end: 0.5, text: ' hi ' }, { t: -1, text: 'x' }, { t: 2 }, 'junk']), [{ t: 1.23, end: 1.23, text: 'hi' }]);
  assert.equal(cleanSegments(Array.from({ length: 10 }, (_, i) => ({ t: i, text: 'a' })), 3).length, 3);
  assert.deepEqual(cleanLabels([{ t: 0, end: 2, label: 'x'.repeat(100) }])[0].label.length, 60);
  const m = moments([{ t: 9, end: 10, text: 'Der Ring' }, { t: 2, end: 3, text: 'Hallo' }], [{ t: 5, end: 6, label: 'ring' }], ['ring']);
  assert.deepEqual(m.map((x) => [x.t, x.kind]), [[5, 'picture'], [9, 'speech']]);
  assert.deepEqual(moments([{ t: 1, end: 2, text: 'a' }], [], []), []);
});

test('viewing LUTs: a 3D .cube is checked before it is stored', () => {
  const rows = (n: number) => Array.from({ length: n ** 3 }, (_, i) => `${(i % n) / (n - 1)} 0.5 1`).join('\n');
  assert.equal(checkCube(`TITLE "x"\n# comment\nLUT_3D_SIZE 2\nDOMAIN_MIN 0 0 0\nDOMAIN_MAX 1 1 1\n${rows(2)}\n`), 2);
  assert.throws(() => checkCube(`LUT_3D_SIZE 2\n${rows(2).split('\n').slice(1).join('\n')}`), /has 8 rows; this file has 7/);
  assert.throws(() => checkCube('LUT_1D_SIZE 4\n0 0 0'), /1D LUT/);
  assert.throws(() => checkCube(`LUT_3D_SIZE 2\nDOMAIN_MAX 2 2 2\n${rows(2)}`), /DOMAIN_MAX must be 1/);
  assert.throws(() => checkCube(`LUT_3D_SIZE 2\n0 0\n`), /not three numbers/);
  assert.throws(() => checkCube(''), /LUT_3D_SIZE is missing/);
});

test('archive: a copy that does not match the clip\'s SHA-256 leaves the original where it was', async () => {
  const { mkdtempSync, mkdirSync, writeFileSync, existsSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const root = mkdtempSync(join(tmpdir(), 'arc-')), lib = join(root, 'lib'), arc = join(root, 'arc');
  mkdirSync(join(lib, '2026/shoot'), { recursive: true });
  writeFileSync(join(lib, '2026/shoot/C0001.MP4'), 'video');
  writeFileSync(join(lib, '2026/shoot/C0001M01.XML'), '<xml/>');
  let committed = false;
  await assert.rejects(moveOriginal(lib, arc, '2026/shoot/C0001.MP4', 'f'.repeat(64), async () => { committed = true; }), /does not match/);
  assert.ok(!committed && existsSync(join(lib, '2026/shoot/C0001.MP4')) && !existsSync(join(arc, '2026/shoot/C0001.MP4')));
  const { createHash } = await import('node:crypto');
  await moveOriginal(lib, arc, '2026/shoot/C0001.MP4', createHash('sha256').update('video').digest('hex'), async () => { committed = true; });
  assert.ok(committed && existsSync(join(arc, '2026/shoot/C0001M01.XML')) && !existsSync(join(lib, '2026/shoot/C0001.MP4')), 'sidecars move along');
});


test('scene search: best frame per clip, only clips close to the best match', async () => {
  const { bestFrames, frameStep, unit } = await import('../dist/scenes/scenes.module.js');
  const { withScene } = await import('../dist/search/search.module.js');
  const vec = (...head: number[]) => unit([...head, ...new Array(512 - head.length).fill(0)]);
  const bytes = (...vs: Float32Array[]) => new Uint8Array(Buffer.concat(vs.map((v) => Buffer.from(v.buffer))));
  const text = vec(1, 0);
  const hits = bestFrames(text, [
    { assetId: 'a', times: [0, 5, 10], vectors: bytes(vec(0, 1), vec(1, 0.1), vec(0, 1)) }, // match at 5 s
    { assetId: 'b', times: [0], vectors: bytes(vec(1, 0.4)) }, // weaker (0.93 vs 0.99), inside the 0.1 margin
    { assetId: 'c', times: [0], vectors: bytes(vec(0, 1)) }, // unrelated
    { assetId: 'd', times: [], vectors: new Uint8Array() }, // a clip without readable frames
  ], 0.2, 0.1);
  assert.deepEqual(hits.map((h: any) => [h.assetId, h.t]), [['a', 5], ['b', 0]]);
  assert.deepEqual(bestFrames(text, [{ assetId: 'c', times: [0], vectors: bytes(vec(0, 1)) }]), [], 'below the floor');
  assert.equal(frameStep(30), 5);
  assert.equal(frameStep(null), 5);
  assert.equal(frameStep(600), 10);
  assert.deepEqual(withScene([{ t: 9, kind: 'speech', text: 'hi' }], 3, ' dog '), [{ t: 3, kind: 'picture', text: 'dog' }, { t: 9, kind: 'speech', text: 'hi' }]);
  assert.equal(withScene([{ t: 3.4, kind: 'picture', text: 'dog' }], 3, 'dog').length, 1, 'no duplicate of a label moment');
});

test('push identity: one id per install and user, HMAC only with a secret', async () => {
  const { pushIdentity } = await import('../dist/push/push.module.js');
  const key = Buffer.alloc(32, 7), other = Buffer.alloc(32, 8);
  const a = pushIdentity(key, 'u1', '');
  assert.match(a.externalId, /^hangar:[0-9a-f]{12}:u1$/);
  assert.equal(a.identityHash, null);
  assert.notEqual(pushIdentity(other, 'u1', '').externalId, a.externalId, 'installs differ');
  assert.ok(!a.externalId.includes(key.toString('hex').slice(0, 12)), 'the key is not exposed');
  assert.match(pushIdentity(key, 'u1', 's').identityHash!, /^[0-9a-f]{64}$/);
});
