import type { IncomingMessage, ServerResponse } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { extname } from 'node:path';

export type Req = IncomingMessage & { params: Record<string, string>; query: URLSearchParams; path: string };
export type Res = ServerResponse;
export type Handler = (req: Req, res: Res) => Promise<unknown> | unknown;

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

/** ponytail: 30-line router instead of a framework; routes are a flat list matched in order. */
export function router() {
  const routes: { method: string; re: RegExp; keys: string[]; fn: Handler }[] = [];
  const add = (method: string, pattern: string, fn: Handler) => {
    const keys: string[] = [];
    const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
    routes.push({ method, re, keys, fn });
  };
  const handle = async (req: IncomingMessage, res: Res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    const r = req as Req;
    r.path = url.pathname; r.query = url.searchParams; r.params = {};
    try {
      for (const route of routes) {
        if (route.method !== req.method && !(route.method === 'GET' && req.method === 'HEAD')) continue;
        const m = url.pathname.match(route.re);
        if (!m) continue;
        route.keys.forEach((k, i) => (r.params[k] = decodeURIComponent(m[i + 1])));
        const out = await route.fn(r, res);
        if (!res.writableEnded && !res.headersSent && out !== undefined) json(res, 200, out);
        return;
      }
      throw new HttpError(404, 'Not found');
    } catch (e: any) {
      const status = e instanceof HttpError ? e.status : 500;
      if (status === 500) console.error(req.method, req.url, e);
      if (!res.headersSent) json(res, status, { error: status === 500 ? 'Internal error' : e.message });
      else res.destroy();
    }
  };
  return { get: (p: string, f: Handler) => add('GET', p, f), post: (p: string, f: Handler) => add('POST', p, f),
    patch: (p: string, f: Handler) => add('PATCH', p, f), put: (p: string, f: Handler) => add('PUT', p, f),
    del: (p: string, f: Handler) => add('DELETE', p, f), head: (p: string, f: Handler) => add('HEAD', p, f), handle };
}

export type Router = ReturnType<typeof router>;

export function json(res: Res, status: number, body: unknown) {
  const s = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(s) });
  res.end(s);
}

export async function body<T = any>(req: IncomingMessage, limit = 1 << 20): Promise<T> {
  const chunks: Buffer[] = [];
  let n = 0;
  for await (const c of req) {
    n += c.length;
    if (n > limit) throw new HttpError(413, 'Body too large');
    chunks.push(c);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  if (!text) return {} as T;
  const type = req.headers['content-type'] ?? '';
  if (type.includes('application/x-www-form-urlencoded')) return Object.fromEntries(new URLSearchParams(text)) as T;
  try { return JSON.parse(text); } catch { throw new HttpError(400, 'Invalid JSON'); }
}

const TYPES: Record<string, string> = { '.jpg': 'image/jpeg', '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.html': 'text/html; charset=utf-8', '.fcpxml': 'application/xml' };

/** Stream a file with HTTP Range support (AVPlayer and resumable downloads need it). */
export async function sendFile(req: IncomingMessage, res: Res, path: string, opts: { download?: string; cache?: boolean } = {}) {
  const s = await stat(path).catch(() => null);
  if (!s?.isFile()) throw new HttpError(404, 'File not found');
  const headers: Record<string, string | number> = {
    'content-type': TYPES[extname(path).toLowerCase()] ?? 'application/octet-stream', 'accept-ranges': 'bytes',
    'cache-control': opts.cache ? 'private, max-age=86400' : 'private, no-cache', 'last-modified': s.mtime.toUTCString(),
  };
  if (opts.download) headers['content-disposition'] = `attachment; filename*=UTF-8''${encodeURIComponent(opts.download)}`;
  const m = (req.headers.range ?? '').match(/^bytes=(\d*)-(\d*)$/);
  if (m && (m[1] || m[2])) {
    let start = m[1] ? Number(m[1]) : s.size - Number(m[2]);
    let end = m[1] && m[2] ? Math.min(Number(m[2]), s.size - 1) : s.size - 1;
    if (start < 0) start = 0;
    if (start > end || start >= s.size) { res.writeHead(416, { 'content-range': `bytes */${s.size}` }); return res.end(); }
    res.writeHead(206, { ...headers, 'content-range': `bytes ${start}-${end}/${s.size}`, 'content-length': end - start + 1 });
    if (req.method === 'HEAD') return res.end();
    createReadStream(path, { start, end }).pipe(res);
    return;
  }
  res.writeHead(200, { ...headers, 'content-length': s.size });
  if (req.method === 'HEAD') return res.end();
  createReadStream(path).pipe(res);
}
