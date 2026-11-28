import { Body, Controller, Get, HttpCode, Param, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { createHmac, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import type { Share } from '../generated/prisma/client';
import { Public } from '../auth/auth.guard';
import { checkPassword } from '../auth/passwords';
import { sendFile } from '../common/send-file';
import { fail } from '../common/util';
import { config } from '../config';
import { posterPath, proxyPath } from '../import/files';
import { assetsOfShoot, getShoot } from '../library/serialize';
import { DbService } from '../prisma/db.service';
import { SettingsService } from '../settings/settings.service';

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const CSS = `body{margin:0;background:#0B0C0E;color:#E9ECEF;font:15px/1.5 -apple-system,system-ui,sans-serif}
main{max-width:1180px;margin:0 auto;padding:40px 24px}h1{font-size:28px;margin:0}
.meta{font:13px ui-monospace,SFMono-Regular,monospace;color:#959CA4;margin:6px 0 28px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:20px}
figure{margin:0;position:relative}.wm{position:absolute;inset:0 0 auto 0;aspect-ratio:16/9;display:flex;align-items:center;justify-content:center;pointer-events:none;font:600 22px system-ui,sans-serif;color:rgba(255,255,255,.35);text-shadow:0 1px 3px rgba(0,0,0,.5);transform:rotate(-12deg)}
footer{margin-top:40px;font-size:12px;color:#959CA4;white-space:pre-line}video,img{width:100%;aspect-ratio:16/9;object-fit:cover;background:#15171A;display:block}
figcaption{display:flex;justify-content:space-between;gap:8px;font:12px ui-monospace,SFMono-Regular,monospace;color:#C9CDD2;padding-top:6px}
a{color:var(--accent)}form{display:flex;gap:8px;margin-top:24px}input,button{font:inherit;padding:10px 12px;border-radius:8px;border:1px solid #2A2E33;background:#15171A;color:#E9ECEF}
button{background:var(--accent);color:#0B0C0E;border:0;font-weight:600;cursor:pointer}`;
type Brand = { name: string; accent: string; address: string };
const page = (b: Brand, title: string, inner: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>${esc(title)} · ${esc(b.name)}</title><style>:root{--accent:${esc(b.accent)}}${CSS}</style></head><body><main>${inner}
<footer>${esc(b.name)}${b.address ? `\n${esc(b.address)}` : ''}</footer></main></body></html>`;
const html = (res: Response, status: number, s: string) => {
  res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer' });
  res.end(s);
};
const dur = (s: number | null) => s == null ? '' : `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;

/** Public share pages (/s/:token): no account, optional password unlocked by an HMAC cookie. */
@Public() @Controller('s')
export class PublicShareController {
  private secret?: Promise<string>;
  constructor(private readonly db: DbService, private readonly settings: SettingsService) {}

  private brand = (): Brand => ({ name: this.settings.get('workspace.name'), accent: this.settings.get('workspace.accentColor'),
    address: this.settings.get('workspace.businessAddress') });
  /** Admins can switch downloads off for every link at once. */
  private download = (s: Share) => (this.settings.get('shares.allowDownloads') ? s.download : 'none');

  /** Per-install secret for unlock cookies, kept in meta. */
  private async sig(token: string) {
    this.secret ??= (async () => {
      const row = await this.db.meta.findUnique({ where: { k: 'secret' } });
      if (row) return row.v;
      return (await this.db.meta.upsert({ where: { k: 'secret' }, create: { k: 'secret', v: randomUUID() }, update: {} })).v;
    })();
    return createHmac('sha256', await this.secret).update(token).digest('base64url');
  }

  private async load(req: Request, token: string) {
    const s = await this.db.share.findUnique({ where: { token } });
    if (!s || (s.expiresAt && s.expiresAt < new Date())) throw fail(404, 'This link has expired or was turned off');
    const unlocked = !s.pass || (req.headers.cookie ?? '').includes(`hs_${s.token}=${await this.sig(s.token)}`);
    return { s, unlocked };
  }
  private async clipsOf(s: Share) {
    return (await assetsOfShoot(this.db, s.shootId)).filter((a) => !a.rejected && a.rating >= s.minRating);
  }

  @Get(':token')
  async view(@Param('token') token: string, @Req() req: Request, @Res() res: Response) {
    let share;
    try { share = await this.load(req, token); } catch (e: any) {
      return html(res, 404, page(this.brand(), 'Link not available', `<h1>Link not available</h1><p class="meta">${esc(e.message)}</p>`));
    }
    const { s, unlocked } = share;
    const shoot = (await getShoot(this.db, s.shootId))!;
    if (!unlocked) return html(res, 401, page(this.brand(), shoot.name, `<h1>${esc(shoot.name)}</h1><p class="meta">This shoot is password protected.</p>
      <form method="post" action="/s/${esc(s.token)}"><label>Password <input type="password" name="password" required autofocus></label><button>Open</button></form>`));
    const base = `/s/${esc(s.token)}/a`, dl = this.download(s), wm = this.settings.get('shares.watermark');
    const items = (await this.clipsOf(s)).map((a) => `<figure>${a.kind === 'video' && a.hasProxy
      ? `<video controls preload="none" playsinline poster="${base}/${a.id}/poster.jpg" src="${base}/${a.id}/proxy.mp4"></video>`
      : `<img loading="lazy" alt="" src="${base}/${a.id}/poster.jpg">`}${wm ? `<span class="wm">${esc(wm)}</span>` : ''}
      <figcaption><span>${esc(a.camera.roll)} · ${esc(a.fileName)}</span><span>${dur(a.duration)}${dl !== 'none'
        ? ` · <a href="${base}/${a.id}/${dl === 'original' ? 'original' : 'proxy.mp4'}" download>Download</a>` : ''}</span></figcaption></figure>`).join('');
    const cams = shoot.cameras.map((c) => `${c.roll} ${c.make} ${c.model}`).join(' · ');
    html(res, 200, page(this.brand(), shoot.name, `<h1>${esc(shoot.name)}</h1><p class="meta">${esc(shoot.startAt.slice(0, 10))} · ${esc(cams)}</p><div class="grid">${items || '<p>No clips.</p>'}</div>`));
  }

  @Post(':token') @HttpCode(303)
  async unlock(@Param('token') token: string, @Body() b: { password?: unknown }, @Req() req: Request, @Res() res: Response) {
    const { s } = await this.load(req, token);
    if (s.pass && checkPassword(String(b?.password ?? ''), s.pass)) {
      res.writeHead(303, { location: `/s/${s.token}`, 'set-cookie': `hs_${s.token}=${await this.sig(s.token)}; Path=/s/${s.token}; HttpOnly; SameSite=Lax; Max-Age=604800` }).end();
    } else res.writeHead(303, { location: `/s/${s.token}` }).end();
  }

  @Get(':token/a/:id/:file')
  async file(@Param('token') token: string, @Param('id') id: string, @Param('file') f: string, @Req() req: Request, @Res() res: Response) {
    const { s, unlocked } = await this.load(req, token);
    if (!unlocked) throw fail(401, 'Locked');
    const a = (await this.clipsOf(s)).find((x) => x.id === id);
    if (!a) throw fail(404, 'Not in this share');
    if (f === 'poster.jpg') return sendFile(req, res, posterPath(config, a.id), { cache: true });
    // ponytail: proxies always stream for playback; "none" only hides the download link.
    if (f === 'proxy.mp4') return sendFile(req, res, proxyPath(config, a.id));
    if (f === 'original' && this.download(s) === 'original') return sendFile(req, res, join(config.library, a.relPath), { download: a.fileName });
    throw fail(403, 'Not allowed for this link');
  }
}
