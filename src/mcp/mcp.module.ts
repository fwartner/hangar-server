import { All, Controller, Get, Module, Req, Res } from '@nestjs/common';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { bearer } from '../auth/auth.guard';
import { config } from '../config';
import { SettingsService } from '../settings/settings.service';

/**
 * MCP server (Streamable HTTP, stateless) at /mcp for AI assistants. Callers sign in with a normal Hangar token
 * (`Authorization: Bearer …`). Every tool calls Hangar's own API over loopback with that token, so permissions,
 * validation and events are exactly the same as in the apps.
 */
type Api = <T = any>(path: string, init?: { method?: string; json?: unknown }) => Promise<T>;

const text = (v: unknown) => ({ content: [{ type: 'text' as const, text: typeof v === 'string' ? v : JSON.stringify(v, null, 2) }] });
const minutes = (s: number) => `${Math.round(s / 60)} min`;

export function buildServer(api: Api, name: string) {
  const s = new McpServer({ name: `hangar (${name})`, version: '0.4.0' });
  // ponytail: tools read the full sync snapshot; add search endpoints when libraries reach tens of thousands of clips.
  const library = () => api<{ shoots: any[]; assets: any[]; projects: any[]; clients: any[] }>('/api/sync?since=0');

  s.registerTool('library_status', { title: 'Library status', description: 'Storage use, clip counts and the import queue.',
    annotations: { readOnlyHint: true } }, async () => text(await api('/api/status')));

  s.registerTool('list_projects', { title: 'List projects', description: 'Projects you can see, with client, team, status and dates.',
    annotations: { readOnlyHint: true } }, async () => text(await api('/api/projects')));

  s.registerTool('find_shoots', {
    title: 'Find shoots',
    description: 'Shoots you can see, newest first. Filter by text (name, place, tags, camera), project, or date range.',
    inputSchema: {
      query: z.string().optional().describe('Words to match in name, place, tags or camera model'),
      projectId: z.string().optional().describe('Only this project; use "inbox" for shoots without a project'),
      from: z.string().optional().describe('ISO date, inclusive'), to: z.string().optional().describe('ISO date, inclusive'),
      limit: z.number().int().min(1).max(200).default(25),
    },
    annotations: { readOnlyHint: true },
  }, async ({ query, projectId, from, to, limit }) => {
    const { shoots } = await library();
    const words = (query ?? '').toLowerCase().split(/\s+/).filter(Boolean);
    const hit = (sh: any) => {
      const hay = [sh.name, sh.place, ...(sh.tags ?? []), ...(sh.cameras ?? []).map((c: any) => `${c.make} ${c.model}`)].join(' ').toLowerCase();
      return words.every((w) => hay.includes(w));
    };
    const out = shoots
      .filter((sh) => hit(sh) && (!projectId || (projectId === 'inbox' ? !sh.projectId : sh.projectId === projectId))
        && (!from || sh.endAt >= from) && (!to || sh.startAt.slice(0, 10) <= to))
      .sort((a, b) => b.startAt.localeCompare(a.startAt)).slice(0, limit)
      .map((sh) => ({ id: sh.id, name: sh.name, place: sh.place, start: sh.startAt, clips: sh.assetCount, runtime: minutes(sh.runtime),
        cameras: (sh.cameras ?? []).map((c: any) => `${c.make} ${c.model}`.trim()), projectId: sh.projectId, tags: sh.tags }));
    return text(out.length ? out : 'No shoots match.');
  });

  s.registerTool('get_shoot', {
    title: 'Get shoot', description: 'One shoot with all its clips: camera, duration, resolution, frame rate, codec, rating, tags and markers.',
    inputSchema: { shootId: z.string() }, annotations: { readOnlyHint: true },
  }, async ({ shootId }) => {
    const { shoots, assets } = await library();
    const sh = shoots.find((x) => x.id === shootId);
    if (!sh) return { ...text('No shoot with that id, or you cannot see it.'), isError: true };
    const clips = assets.filter((a) => a.shootId === shootId).map((a) => ({ id: a.id, file: a.fileName, camera: `${a.camera.make} ${a.camera.model}`.trim(),
      roll: a.camera.roll, captured: a.capturedAt, seconds: a.duration, size: `${a.width}x${a.height}`, fps: a.fps, codec: a.codec,
      profile: a.colorProfile, rating: a.rating, rejected: a.rejected, tags: a.tags, markers: a.markers, notes: a.notes || undefined }));
    return text({ ...sh, clips });
  });

  s.registerTool('rate_clip', {
    title: 'Rate or tag a clip', description: 'Set the star rating (0 to 5), reject flag, tags or notes of a clip. Needs edit rights on its shoot.',
    inputSchema: { clipId: z.string(), rating: z.number().int().min(0).max(5).optional(), rejected: z.boolean().optional(),
      tags: z.array(z.string()).optional(), notes: z.string().optional() },
  }, async ({ clipId, ...patch }) => text(await api(`/api/assets/${encodeURIComponent(clipId)}`, { method: 'PATCH', json: patch })));

  s.registerTool('move_shoot', {
    title: 'Move shoot to a project', description: 'File a shoot into a project, or back into the Inbox with projectId null.',
    inputSchema: { shootId: z.string(), projectId: z.string().nullable() },
  }, async ({ shootId, projectId }) => text(await api(`/api/shoots/${encodeURIComponent(shootId)}`, { method: 'PATCH', json: { projectId } })));

  s.registerTool('create_share_link', {
    title: 'Create share link', description: 'A link a client can open to watch a shoot. Optional expiry, minimum rating, downloads and password.',
    inputSchema: { shootId: z.string(), expiresDays: z.number().int().min(1).max(3650).optional(), minRating: z.number().int().min(0).max(5).optional(),
      download: z.boolean().optional(), password: z.string().optional() },
  }, async (args) => text(await api('/api/shares', { method: 'POST', json: args })));

  s.registerTool('search', {
    title: 'Search footage', description: 'Full-text search over shoots and clips (names, places, tags, notes, cameras, codecs, comments, and what is said or seen in indexed clips; clips carry moments with the time in seconds) with optional filters.',
    inputSchema: { query: z.string(), projectId: z.string().optional(), cameraModel: z.string().optional(), minRating: z.number().int().min(0).max(5).optional(),
      from: z.string().optional(), to: z.string().optional(), limit: z.number().int().min(1).max(100).default(20) },
    annotations: { readOnlyHint: true },
  }, async ({ query, projectId, cameraModel, minRating, from, to, limit }) => {
    const p = new URLSearchParams({ q: query, limit: String(limit) });
    for (const [k, v] of Object.entries({ projectId, cameraModel, rating: minRating, from, to })) if (v != null) p.set(k, String(v));
    const r = await api<{ shoots: any[]; clips: any[] }>(`/api/search?${p}`);
    return text({ shoots: r.shoots.map((s) => ({ id: s.id, name: s.name, place: s.place, start: s.startAt, clips: s.assetCount })),
      clips: r.clips.map((c) => ({ id: c.id, file: c.fileName, shoot: c.shootName, shootId: c.shootId, camera: `${c.camera.make} ${c.camera.model}`.trim(),
        seconds: c.duration, rating: c.rating, comments: c.comments })) });
  });

  s.registerTool('add_comment', {
    title: 'Comment on a clip', description: 'Adds a team comment to a clip, optionally at a time in seconds. @Name mentions notify people.',
    inputSchema: { clipId: z.string(), body: z.string().min(1), timecode: z.number().min(0).optional() },
  }, async ({ clipId, body, timecode }) => text(await api(`/api/assets/${encodeURIComponent(clipId)}/comments`, { method: 'POST', json: { body, timecode } })));

  s.registerTool('list_share_links', { title: 'List share links', description: 'Share links you created or can manage.',
    annotations: { readOnlyHint: true } }, async () => text(await api('/api/shares')));

  return s;
}

@Controller('mcp')
export class McpController {
  constructor(private readonly settings: SettingsService) {}

  @All()
  async handle(@Req() req: Request, @Res() res: Response) {
    if (!this.settings.get('integrations.mcpEnabled')) return void res.status(404).json({ error: 'MCP is turned off. An admin can turn it on under Settings, Integrations.' });
    if (req.method !== 'POST') return void res.status(405).set('allow', 'POST').json({ error: 'Use POST (stateless Streamable HTTP)' });
    const token = bearer(req)!;
    const api: Api = async (path, init = {}) => {
      const r = await fetch(`http://127.0.0.1:${config.port}${path}`, { method: init.method ?? 'GET',
        headers: { authorization: `Bearer ${token}`, ...(init.json !== undefined ? { 'content-type': 'application/json' } : {}) },
        body: init.json !== undefined ? JSON.stringify(init.json) : undefined });
      const body: any = r.status === 204 ? null : await r.json().catch(() => null);
      if (!r.ok) throw new Error(body?.error ?? `Request failed (${r.status})`);
      return body;
    };
    const server = buildServer(api, this.settings.get('workspace.name'));
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => { void transport.close(); void server.close(); });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  }
}

/** What the Server page shows: whether MCP is on, the address to paste into a client and the tools. */
@Controller('api/mcp')
export class McpInfoController {
  constructor(private readonly settings: SettingsService) {}
  private static tools = Object.entries((buildServer(async () => null as any, '') as any)._registeredTools as Record<string, { title?: string; description?: string }>)
    .map(([name, t]) => ({ name, title: t.title ?? name, description: t.description ?? '' }));

  @Get()
  info() {
    const base = this.settings.get('workspace.publicUrl');
    return { enabled: !!this.settings.get('integrations.mcpEnabled'), url: base ? `${base}/mcp` : '', tools: McpInfoController.tools };
  }
}

@Module({ controllers: [McpController, McpInfoController] })
export class McpModule {}
