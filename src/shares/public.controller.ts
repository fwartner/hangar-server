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
export const CSS = `@font-face{font-family:'Source Sans 3';font-style:normal;font-weight:200 900;font-display:swap;src:url(/admin/sans-latin.woff2) format('woff2');unicode-range:U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD}
@font-face{font-family:'Source Sans 3';font-style:normal;font-weight:200 900;font-display:swap;src:url(/admin/sans-latin-ext.woff2) format('woff2');unicode-range:U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+1E00-1E9F,U+20A0-20AB,U+20AD-20C0,U+2C60-2C7F,U+A720-A7FF}
/* Edit bay for client pages: the footage on graphite, metadata in mono, square corners. Buttons take the workspace's own colour. */
:root{color-scheme:dark;--page:#0E0E10;--surface:#151517;--line:#2A2A2F;--row:#1C1C1F;--fill:#232327;--input:#3A3A40;--text:#EDEDEF;--body:#BEBEC4;--dim:#86868E;--ok:#3DCB8B;--mono:ui-monospace,'SF Mono','JetBrains Mono',Menlo,Consolas,monospace;--shadow:0 12px 32px rgba(0,0,0,.5)}
*{box-sizing:border-box}html{background:var(--page)}body{margin:0;background:var(--page);color:var(--text);font:400 15px/1.5 'Source Sans 3','Source Sans Pro',-apple-system,BlinkMacSystemFont,system-ui,sans-serif;-webkit-font-smoothing:antialiased}
.n{font-family:var(--mono);font-size:.9em;font-variant-numeric:tabular-nums}a{color:var(--text);text-decoration-color:var(--accent);text-decoration-thickness:1px;text-underline-offset:3px}a:hover{color:var(--accent)}
header{min-height:56px;display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:10px 32px;border-bottom:1px solid var(--line)}
.logo{height:28px;max-width:160px;object-fit:contain;border-radius:2px;display:block}.mark{width:28px;height:28px;border-radius:2px;background:var(--accent);color:var(--on);display:grid;place-items:center;font-weight:800;font-size:11px;flex:none}
.org{font-weight:600;font-size:15px;flex:1}.until{font:400 11px/1 var(--mono);text-transform:uppercase;letter-spacing:.06em;color:var(--dim)}
main{max-width:1320px;margin:0 auto;padding:32px 32px 56px}h1{font-size:28px;font-weight:600;line-height:34px;margin:0;letter-spacing:-.01em;text-wrap:balance}
.meta{color:var(--dim);margin:6px 0 28px;font:400 12px/1.5 var(--mono);text-transform:uppercase;letter-spacing:.05em}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:24px 12px}
figure{margin:0;position:relative}.wm{position:absolute;inset:0 0 auto 0;aspect-ratio:16/9;display:flex;align-items:center;justify-content:center;pointer-events:none;font:600 18px var(--mono);color:rgba(255,255,255,.4);transform:rotate(-12deg)}
video,img.still{width:100%;aspect-ratio:16/9;object-fit:cover;background:#000;display:block;border-radius:2px;box-shadow:0 0 0 1px var(--line)}
figcaption{display:flex;justify-content:space-between;align-items:baseline;gap:12px;padding-top:8px;font-size:14px}
figcaption b{font-weight:600;overflow-wrap:anywhere}figcaption small{display:block;font:400 11px/1.6 var(--mono);color:var(--dim)}figcaption a{font-weight:600;font-size:13px;white-space:nowrap}
footer{padding:24px 32px 32px;text-align:center;font:400 11px/1.6 var(--mono);color:var(--dim);white-space:pre-line;border-top:1px solid var(--line)}
.lock{min-height:calc(100vh - 80px);display:flex;align-items:center;justify-content:center;padding:40px 16px;background:none}
.lock form{width:100%;max-width:420px;padding:32px;border-radius:4px;background:var(--surface);border:1px solid var(--line);box-shadow:var(--shadow);display:flex;flex-direction:column;gap:18px}
.lock .who{display:flex;align-items:center;gap:10px;font-weight:600}.lock h1{font-size:24px;line-height:30px}.lock p{margin:0;color:var(--body)}
label{display:flex;flex-direction:column;gap:6px;font:400 11px/1.4 var(--mono);text-transform:uppercase;letter-spacing:.06em;color:var(--dim)}label>*{font-family:'Source Sans 3','Source Sans Pro',system-ui,sans-serif;text-transform:none;letter-spacing:0}label:has(>[type=checkbox]){font:400 13px/1.4 'Source Sans 3','Source Sans Pro',system-ui,sans-serif;text-transform:none;letter-spacing:0;color:var(--body)}
input{font:inherit;font-size:15px;height:34px;padding:0 10px;border-radius:3px;border:1px solid var(--input);background:var(--page);color:var(--text);outline:none}
input:focus{border-color:var(--accent);box-shadow:0 0 0 1px var(--accent)}
button{font:inherit;font-size:14px;height:34px;padding:0 16px;border:1px solid var(--accent);border-radius:3px;background:var(--accent);color:var(--on);font-weight:600;cursor:pointer}button:hover{filter:brightness(1.1)}button:active{transform:translateY(1px)}
a:focus-visible,button:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
@media (max-width:640px){header{padding:10px 16px}.until{flex-basis:100%}main{padding:20px 16px 40px}h1{font-size:24px;line-height:30px}.lock form{padding:24px}}`;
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
<meta name="robots" content="noindex"><title>${esc(title)}, ${esc(b.name)}</title><style>:root{--accent:${esc(b.accent)};--on:${onAccent(b.accent)}}${CSS}</style></head><body>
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
