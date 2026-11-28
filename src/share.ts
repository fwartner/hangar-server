import { createHmac } from 'node:crypto';
import { join } from 'node:path';
import { type Db, assetsOfShoot, getShoot } from './db.ts';
import { HttpError, body, sendFile, type Req, type Res } from './http.ts';
import { checkPassword } from './auth.ts';
import { posterPath, proxyPath } from './importer.ts';
import type { Config } from './config.ts';

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const CSS = `body{margin:0;background:#0B0C0E;color:#E9ECEF;font:15px/1.5 -apple-system,system-ui,sans-serif}
main{max-width:1180px;margin:0 auto;padding:40px 24px}h1{font-size:28px;margin:0}
.meta{font:13px ui-monospace,SFMono-Regular,monospace;color:#959CA4;margin:6px 0 28px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:20px}
figure{margin:0}video,img{width:100%;aspect-ratio:16/9;object-fit:cover;background:#15171A;display:block}
figcaption{display:flex;justify-content:space-between;gap:8px;font:12px ui-monospace,SFMono-Regular,monospace;color:#C9CDD2;padding-top:6px}
a{color:#E85AD8}form{display:flex;gap:8px;margin-top:24px}input,button{font:inherit;padding:10px 12px;border-radius:8px;border:1px solid #2A2E33;background:#15171A;color:#E9ECEF}
button{background:#E85AD8;color:#0B0C0E;border:0;font-weight:600;cursor:pointer}`;
const page = (title: string, inner: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>${esc(title)}</title><style>${CSS}</style></head><body><main>${inner}</main></body></html>`;
const html = (res: Res, status: number, s: string) => { res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer' }); res.end(s); };
const dur = (s: number | null) => s == null ? '' : `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;

type R = { get: (p: string, f: (req: Req, res: Res) => unknown) => void; post: (p: string, f: (req: Req, res: Res) => unknown) => void };

export function shareRoutes(r: R, db: Db, cfg: Config) {
  // Unlock cookie for password-protected shares: HMAC of the token with a per-install secret.
  const secret = (db.prepare(`SELECT v FROM meta WHERE k = 'secret'`).get() as any)?.v
    ?? (() => { const v = crypto.randomUUID(); db.prepare(`INSERT INTO meta(k, v) VALUES('secret', ?)`).run(v); return v; })();
  const sig = (token: string) => createHmac('sha256', secret).update(token).digest('base64url');

  const load = (req: Req) => {
    const s = db.prepare('SELECT * FROM shares WHERE token = ?').get(req.params.token) as any;
    if (!s || (s.expires_at && s.expires_at < new Date().toISOString())) throw new HttpError(404, 'This link has expired or was turned off');
    const unlocked = !s.pass || (req.headers.cookie ?? '').includes(`hs_${s.token}=${sig(s.token)}`);
    return { s, unlocked };
  };
  const clipsOf = (s: any) => assetsOfShoot(db, s.shoot_id).filter((a) => !a.rejected && a.rating >= s.min_rating);

  r.get('/s/:token', (req, res) => {
    let share;
    try { share = load(req); } catch (e: any) { return html(res, 404, page('Hangar', `<h1>Link not available</h1><p class="meta">${esc(e.message)}</p>`)); }
    const { s, unlocked } = share;
    const shoot = getShoot(db, s.shoot_id)!;
    if (!unlocked) return html(res, 401, page(shoot.name, `<h1>${esc(shoot.name)}</h1><p class="meta">This shoot is password protected.</p>
      <form method="post" action="/s/${esc(s.token)}"><label>Password <input type="password" name="password" required autofocus></label><button>Open</button></form>`));
    const base = `/s/${esc(s.token)}/a`;
    const items = clipsOf(s).map((a) => `<figure>${a.kind === 'video' && a.hasProxy
      ? `<video controls preload="none" playsinline poster="${base}/${a.id}/poster.jpg" src="${base}/${a.id}/proxy.mp4"></video>`
      : `<img loading="lazy" alt="" src="${base}/${a.id}/poster.jpg">`}
      <figcaption><span>${esc(a.camera.roll)} · ${esc(a.fileName)}</span><span>${dur(a.duration)}${s.download !== 'none'
        ? ` · <a href="${base}/${a.id}/${s.download === 'original' ? 'original' : 'proxy.mp4'}" download>Download</a>` : ''}</span></figcaption></figure>`).join('');
    const cams = shoot.cameras.map((c) => `${c.roll} ${c.make} ${c.model}`).join(' · ');
    html(res, 200, page(shoot.name, `<h1>${esc(shoot.name)}</h1><p class="meta">${esc(shoot.startAt.slice(0, 10))} · ${esc(cams)}</p><div class="grid">${items || '<p>No clips.</p>'}</div>`));
  });
  r.post('/s/:token', async (req, res) => {
    const { s } = load(req), b = await body(req, 4096);
    if (s.pass && checkPassword(String(b.password ?? ''), s.pass)) {
      res.writeHead(303, { location: `/s/${s.token}`, 'set-cookie': `hs_${s.token}=${sig(s.token)}; Path=/s/${s.token}; HttpOnly; SameSite=Lax; Max-Age=604800` }).end();
    } else res.writeHead(303, { location: `/s/${s.token}` }).end();
  });
  r.get('/s/:token/a/:id/:file', (req, res) => {
    const { s, unlocked } = load(req);
    if (!unlocked) throw new HttpError(401, 'Locked');
    const a = clipsOf(s).find((x) => x.id === req.params.id);
    if (!a) throw new HttpError(404, 'Not in this share');
    const f = req.params.file;
    if (f === 'poster.jpg') return sendFile(req, res, posterPath(cfg, a.id), { cache: true });
    // ponytail: proxies always stream for playback; "none" only hides the download link.
    if (f === 'proxy.mp4') return sendFile(req, res, proxyPath(cfg, a.id));
    if (f === 'original' && s.download === 'original') return sendFile(req, res, join(cfg.library, a.relPath), { download: a.fileName });
    throw new HttpError(403, 'Not allowed for this link');
  });

  // First-run page: lets the owner create an account from a browser, then points to the apps.
  r.get('/setup', (req, res) => {
    const needs = !db.prepare('SELECT 1 FROM users').get();
    html(res, 200, page('Hangar', needs ? `<h1>Set up Hangar</h1><p class="meta">Create the owner account. Then sign in from the Mac and iPhone apps with this server's address.</p>
      <form id="f" style="flex-direction:column;max-width:360px"><input name="name" placeholder="Name" required><input name="email" type="email" placeholder="Email" required>
      <input name="password" type="password" minlength="8" placeholder="Password (8+ characters)" required><button>Create account</button><p id="m" class="meta"></p></form>
      <script>f.onsubmit=async e=>{e.preventDefault();const d=Object.fromEntries(new FormData(f));d.device='Browser';
      const r=await fetch('/api/setup',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(d)});
      m.textContent=r.ok?'Done. Sign in from the apps.':(await r.json()).error}</script>`
      : `<h1>Hangar is running</h1><p class="meta">Sign in from the Mac or iPhone app with this server's address.</p>`));
  });
}
