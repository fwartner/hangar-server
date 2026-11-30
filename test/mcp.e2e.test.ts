// End to end for the MCP server at /mcp: sign-in required, off until an admin enables it, tools listed and
// callable with the caller's permissions (real MCP client over Streamable HTTP).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { freshDatabase } from './pg.ts';

const dir = mkdtempSync(join(tmpdir(), 'hangar-mcp-'));
const port = 20000 + Math.floor(Math.random() * 1000);
const base = `http://127.0.0.1:${port}`;
const pw = randomUUID();
let server: ChildProcess, db: Awaited<ReturnType<typeof freshDatabase>>, token = '';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const call = (path: string, init: { method?: string; json?: unknown } = {}) => fetch(base + path, { method: init.method ?? 'GET',
  headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(init.json !== undefined ? { 'content-type': 'application/json' } : {}) },
  body: init.json !== undefined ? JSON.stringify(init.json) : undefined });
async function client() {
  const c = new Client({ name: 'test', version: '1' });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } } }));
  return c;
}
const textOf = (r: any) => r.content.map((c: any) => c.text).join('');

before(async () => {
  db = await freshDatabase('hangar_mcp');
  server = spawn(process.execPath, ['dist/main.js'], {
    env: { ...process.env, DATABASE_URL: db.url, PORT: String(port), HANGAR_DATA: join(dir, 'data'), HANGAR_LIBRARY: join(dir, 'library'),
      HANGAR_CACHE: join(dir, 'cache'), HANGAR_INGEST: join(dir, 'ingest'), HANGAR_ADMIN_EMAIL: 'admin@example.com', HANGAR_ADMIN_PASSWORD: pw,
      HANGAR_PUBLIC_URL: '', HANGAR_SECRET_KEY: '', HANGAR_MCP: '', HANGAR_SCENE_SEARCH: '0' },
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  for (let i = 0; i < 150; i++) { if (await fetch(`${base}/api/health`).then((r) => r.ok, () => false)) return; await sleep(100); }
  throw new Error('server did not start');
});
after(async () => { server?.kill(); await new Promise((r) => server?.once('exit', r)); await db?.drop(); });

test('mcp: needs sign-in, is off by default, lists tools and runs them with the caller’s rights', async () => {
  assert.equal((await call('/mcp', { method: 'POST', json: {} })).status, 401);
  token = (await (await call('/api/login', { method: 'POST', json: { email: 'admin@example.com', password: pw } })).json()).token;
  assert.equal((await call('/mcp', { method: 'POST', json: {} })).status, 404, 'off until enabled');
  assert.equal((await call('/api/admin/settings', { method: 'PATCH', json: { 'integrations.mcpEnabled': true } })).status, 200);

  const info = await (await call('/api/mcp')).json();
  assert.equal(info.enabled, true);
  assert.equal(info.tools.length, 10);

  // A token made for an assistant: shown once, listed apart from devices, works for /mcp, revocable.
  const login = token;
  assert.equal((await call('/api/me/tokens', { method: 'POST', json: { name: ' ' } })).status, 400);
  const made = await (await call('/api/me/tokens', { method: 'POST', json: { name: 'Claude Desktop' } })).json();
  assert.equal(made.name, 'Claude Desktop');
  const listed = await (await call('/api/me/tokens')).json();
  assert.deepEqual(listed.map((t: any) => [t.id, t.name, t.lastUsedAt]), [[made.id, 'Claude Desktop', null]]);
  assert.ok(!JSON.stringify(listed).includes(made.token), 'the token is never listed');
  assert.ok(!(await (await call('/api/me')).json()).devices.some((d: any) => d.id === made.id), 'not a device');
  token = made.token;
  const c = await client();
  const names = (await c.listTools()).tools.map((t) => t.name).sort();
  assert.deepEqual(names, ['add_comment', 'create_share_link', 'find_shoots', 'get_shoot', 'library_status', 'list_projects', 'list_share_links', 'move_shoot', 'rate_clip', 'search']);

  const team = await (await call('/api/teams', { method: 'POST', json: { name: 'Production' } })).json();
  const p = await (await call('/api/projects', { method: 'POST', json: { name: 'Harbour image film', teamId: team.id } })).json();
  const projects = JSON.parse(textOf(await c.callTool({ name: 'list_projects', arguments: {} })));
  assert.ok(JSON.stringify(projects).includes('Harbour image film'), JSON.stringify(projects) + JSON.stringify(p));
  assert.equal(textOf(await c.callTool({ name: 'find_shoots', arguments: { query: 'alster' } })), 'No shoots match.');
  const bad = await c.callTool({ name: 'move_shoot', arguments: { shootId: randomUUID(), projectId: null } });
  assert.equal(bad.isError, true, 'API errors surface as tool errors');
  assert.ok(JSON.parse(textOf(await c.callTool({ name: 'library_status', arguments: {} }))));
  await c.close();
  token = login;
  assert.equal((await call('/api/devices/' + made.id, { method: 'DELETE' })).status, 204);
  token = made.token;
  assert.equal((await call('/mcp', { method: 'POST', json: {} })).status, 401, 'revoked');
  token = login;
});
