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

export const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
export const CSS = `:root{color-scheme:dark;--page:#121211;--surface:#1D1D1C;--line:#2E2E2C;--row:#262624;--fill:#282826;--input:#3C3C39;--text:#EDEDE9;--body:#C6C6C0;--dim:#8D8D87;--ok:#62C48A}
*{box-sizing:border-box}html{background:var(--page)}body{margin:0;background:var(--page);color:var(--text);font:15px/1.5 -apple-system,BlinkMacSystemFont,'SF Pro Text',system-ui,sans-serif;-webkit-font-smoothing:antialiased}
.n{font-variant-numeric:tabular-nums}a{color:var(--link)}
header{min-height:56px;display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:10px 32px;background:#191918;border-bottom:1px solid var(--line)}
.logo{height:28px;max-width:140px;object-fit:contain;border-radius:6px;display:block}.mark{width:28px;height:28px;border-radius:7px;background:var(--accent);color:var(--on);display:grid;place-items:center;font-weight:700;font-size:11px;flex:none}
.org{font-weight:600;flex:1}.until{font-size:13px;color:var(--dim)}
main{max-width:1180px;margin:0 auto;padding:36px 32px 56px}h1{font-size:26px;font-weight:600;line-height:1.2;margin:0;letter-spacing:-.01em}
.meta{color:var(--dim);margin:6px 0 28px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:28px 20px}
figure{margin:0;position:relative}.wm{position:absolute;inset:0 0 auto 0;aspect-ratio:16/9;display:flex;align-items:center;justify-content:center;pointer-events:none;font-weight:600;font-size:22px;color:rgba(255,255,255,.45);transform:rotate(-12deg)}
video,img.still{width:100%;aspect-ratio:16/9;object-fit:cover;background:#000;display:block;border-radius:8px;box-shadow:inset 0 0 0 1px rgba(255,255,255,.06)}
figcaption{display:flex;justify-content:space-between;align-items:baseline;gap:12px;padding-top:10px;font-size:14px}
figcaption b{font-weight:600;overflow-wrap:anywhere}figcaption small{display:block;font-size:13px;color:var(--dim)}figcaption a{font-weight:500;font-size:13px;white-space:nowrap}
footer{padding:24px 32px 32px;text-align:center;font-size:12px;color:var(--dim);white-space:pre-line}
.lock{min-height:calc(100vh - 80px);display:flex;align-items:center;justify-content:center;padding:40px 16px}
.lock form{width:100%;max-width:400px;padding:32px;border-radius:12px;background:var(--surface);border:1px solid var(--line);display:flex;flex-direction:column;gap:18px}
.lock .who{display:flex;align-items:center;gap:12px;font-weight:600}.lock h1{font-size:22px}.lock p{margin:0;color:var(--dim)}
label{display:flex;flex-direction:column;gap:6px;font-size:13px;font-weight:500;color:var(--body)}
input{font:inherit;height:42px;padding:0 12px;border-radius:7px;border:1px solid var(--line);background:var(--page);color:var(--text);outline:none}
input:focus{border-color:var(--accent);box-shadow:0 0 0 3px color-mix(in srgb,var(--accent) 22%,transparent)}
button{font:inherit;height:42px;border:0;border-radius:7px;background:var(--accent);color:var(--on);font-weight:600;cursor:pointer}button:hover{filter:brightness(1.08)}
a:focus-visible,button:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
@media (max-width:640px){header{padding:10px 16px}.until{flex-basis:100%}main{padding:24px 16px 40px}h1{font-size:22px}.lock form{padding:24px}}`;
export type Brand = { name: string; accent: string; address: string; logo: string };
/** Readable text colour on the accent: dark on light accents, white on dark ones (WCAG relative luminance). */
export const onAccent = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => { const c = parseInt(hex.slice(i, i + 2), 16) / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.2 ? '#1C1C1B' : '#FFFFFF';
};
export const mark = (b: Brand) => b.logo ? `<img class="logo" src="${esc(b.logo)}" alt="${esc(b.name)}">`
  : `<span class="mark" aria-hidden="true">${esc(b.name.split(/\s+/).map((w) => w[0]).join('').slice(0, 3).toUpperCase())}</span>`;
export const longDay = (d: Date | string) => new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
/** Client page shell; `bare` skips the header (password page shows the brand inside its card). */
export const page = (b: Brand, title: string, inner: string, o: { until?: Date | null; bare?: boolean } = {}) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>${esc(title)}, ${esc(b.name)}</title><style>:root{--accent:${esc(b.accent)};--on:${onAccent(b.accent)};--link:${onAccent(b.accent) === '#FFFFFF' ? '#EDEDE9' : esc(b.accent)}}${CSS}</style></head><body>
${o.bare ? '' : `<header>${mark(b)}<span class="org">${esc(b.name)}</span>${o.until ? `<span class="until">Available until ${longDay(o.until)}</span>` : ''}</header>`}${inner}
<footer>${esc(b.name)}${b.address ? `\n${esc(b.address)}` : ''}</footer></body></html>`;
export const html = (res: Response, status: number, s: string) => {
  res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer' });
  res.end(s);
};
export const dur = (s: number | null) => s == null ? '' : `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;

/** Public share pages (/s/:token): no account, optional password unlocked by an HMAC cookie. */
@Public() @Controller('s')
export class PublicShareController {
  private secret?: Promise<string>;
  constructor(private readonly db: DbService, private readonly settings: SettingsService) {}

  private brand = (): Brand => ({ name: this.settings.get('workspace.name'), accent: this.settings.get('workspace.accentColor'),
    address: this.settings.get('workspace.businessAddress'), logo: this.settings.get('workspace.logo') });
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
      return html(res, 404, page(this.brand(), 'Link not available', `<main><h1>Link not available</h1><p class="meta">${esc(e.message)}. Ask the person who sent it for a new one.</p></main>`));
    }
    const { s, unlocked } = share;
    const shoot = (await getShoot(this.db, s.shootId))!;
    const b = this.brand();
    if (!unlocked) return html(res, 401, page(b, shoot.name, `<main class="lock"><form method="post" action="/s/${esc(s.token)}"><span class="who">${mark(b)}${esc(b.name)}</span>
      <div style="display:flex;flex-direction:column;gap:8px"><h1>${esc(shoot.name)}</h1><p>This shoot is protected. Enter the password from your email or from ${esc(b.name)}.</p></div>
      <label>Password<input type="password" name="password" required autofocus autocomplete="current-password"></label><button>Open shoot</button></form></main>`, { bare: true }));
    const base = `/s/${esc(s.token)}/a`, dl = this.download(s), wm = this.settings.get('shares.watermark');
    const items = (await this.clipsOf(s)).map((a) => `<figure>${a.kind === 'video' && a.hasProxy
      ? `<video controls preload="none" playsinline poster="${base}/${a.id}/poster.jpg" src="${base}/${a.id}/proxy.mp4"></video>`
      : `<img class="still" loading="lazy" alt="" src="${base}/${a.id}/poster.jpg">`}${wm ? `<span class="wm">${esc(wm)}</span>` : ''}
      <figcaption><span><b>${esc(a.fileName)}</b><small class="n">${[`${a.camera.make} ${a.camera.model}`.trim(), dur(a.duration)].filter(Boolean).map(esc).join(', ')}</small></span>${dl !== 'none'
        ? `<a href="${base}/${a.id}/${dl === 'original' ? 'original' : 'proxy.mp4'}" download>Download</a>` : ''}</figcaption></figure>`).join('');
    const cams = shoot.cameras.map((c) => `${c.make} ${c.model}`.trim()).join(', ');
    html(res, 200, page(b, shoot.name, `<main><h1>${esc(shoot.name)}</h1><p class="meta">${esc(longDay(shoot.startAt))}${cams ? `, filmed on ${esc(cams)}` : ''}</p><div class="grid">${items || '<p class="meta">There are no clips in this share yet.</p>'}</div></main>`, { until: s.expiresAt }));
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
