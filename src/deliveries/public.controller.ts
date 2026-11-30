import { Body, Controller, Get, HttpCode, Param, Post, Req, Res } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type { Request, Response } from 'express';
import { createHmac, randomInt, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { Public } from '../auth/auth.guard';
import { checkPassword, hashPassword } from '../auth/passwords';
import { EmailService } from '../email/email.service';
import { sendFile } from '../common/send-file';
import { fail, str } from '../common/util';
import { config } from '../config';
import { Events } from '../events';
import { posterPath, proxyPath } from '../import/files';
import { DbService } from '../prisma/db.service';
import { type Brand, esc, html, mark, page } from '../shares/public.controller';
import { SettingsService } from '../settings/settings.service';

const CSS = `.file{display:flex;align-items:center;justify-content:space-between;gap:12px;font-size:14px}.file span{display:flex;flex-direction:column;min-width:0}.file b{font-weight:600;overflow-wrap:anywhere}.file small{font-size:12px;color:var(--dim)}
.dl{display:grid;grid-template-columns:minmax(0,1fr) 340px;gap:28px;align-items:start}
.tabs{display:inline-flex;gap:2px;padding:2px;flex-wrap:wrap;margin:0 0 20px;background:var(--subtle);border:1px solid var(--line);border-radius:6px}.tabs a{height:26px;display:inline-flex;align-items:center;padding:0 10px;border-radius:4px;text-decoration:none;color:var(--dim);font-size:13px;font-weight:500}.tabs a:hover{color:var(--text)}
.tabs a[aria-current=true]{background:var(--surface);color:var(--text);box-shadow:0 0 0 1px var(--line),0 1px 2px rgba(0,0,0,.05)}
.player video{width:100%;aspect-ratio:16/9;background:#000;border-radius:8px;display:block}
.clips{display:flex;gap:8px;overflow-x:auto;padding:12px 0}.clips a{flex:none;width:150px;text-decoration:none;color:var(--dim);font:400 12px/1.4 var(--mono)}
.clips img{width:150px;aspect-ratio:16/9;object-fit:cover;border-radius:6px;display:block;margin-bottom:4px;background:#000}.clips a[aria-current=true]{color:var(--text)}.clips a[aria-current=true] img{box-shadow:0 0 0 2px var(--text)}
.side{display:flex;flex-direction:column;gap:16px}.box{background:var(--surface);border:1px solid var(--line);border-radius:8px;padding:14px;display:flex;flex-direction:column;gap:12px}
.box h2{font-size:13px;font-weight:600;margin:0}.note{border-top:1px solid var(--row);padding-top:10px;font-size:14px}.note:first-child{border-top:0;padding-top:0}
.note b{font-weight:600}.note .team{font-size:11px;padding:1px 6px;border-radius:999px;background:var(--fill);color:var(--dim)}.tc{border:0;background:var(--fill);border-radius:4px;padding:1px 5px;font:500 11px/1.5 var(--mono);cursor:pointer;height:auto;color:var(--text)}
textarea{font:inherit;font-size:14px;min-height:72px;padding:8px 10px;border-radius:6px;border:1px solid var(--input);background:var(--surface);color:var(--text);resize:vertical;outline:none}textarea:focus{border-color:var(--accent)}
.row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.ghost{background:var(--surface);color:var(--text);border:1px solid var(--input)}
.decided{padding:10px 14px;border-radius:8px;background:color-mix(in srgb,var(--ok) 12%,transparent);color:var(--ok);font-weight:600}.decided.changes{background:var(--row);color:var(--text)}
dialog{border:1px solid var(--line);border-radius:10px;padding:20px;width:min(380px,calc(100vw - 32px));box-shadow:var(--shadow);color:var(--text);background:var(--surface)}dialog::backdrop{background:rgba(23,23,23,.4)}
dialog form{display:flex;flex-direction:column;gap:14px}dialog h2{font-size:15px;font-weight:600;margin:0 0 2px}dialog p{margin:0;color:var(--dim);font-size:13px}dialog .row{flex-direction:row-reverse;justify-content:flex-start}
.msg{white-space:pre-line;color:var(--body);max-width:70ch;margin:0 0 24px}
@media (max-width:900px){.dl{grid-template-columns:minmax(0,1fr)}}`;

/** Client review pages for deliveries (/d/:token): versions, timecoded notes, approve or request changes. No account needed. */
@Public() @Controller('d')
export class PublicDeliveryController {
  private secret?: Promise<string>;
  constructor(private readonly db: DbService, private readonly settings: SettingsService, private readonly events: EventEmitter2, private readonly email: EmailService) {}

  /** Originals unlock when downloads are on and, if the team asked for it, the newest version is approved. */
  private downloadsOpen(d: { download: boolean; downloadAfterApproval: boolean; versions: { number: number; decision: string | null }[] }) {
    const newest = d.versions.reduce((a, v) => (v.number > a.number ? v : a), d.versions[0]);
    return d.download && this.settings.get('shares.allowDownloads') && (!d.downloadAfterApproval || newest?.decision === 'approved');
  }

  private brand = (): Brand => ({ name: this.settings.get('workspace.name'), accent: this.settings.get('workspace.accentColor'),
    address: this.settings.get('workspace.businessAddress'), logo: this.settings.get('workspace.logo') });

  private async sig(token: string) {
    this.secret ??= (async () => (await this.db.meta.upsert({ where: { k: 'secret' }, create: { k: 'secret', v: randomUUID() }, update: {} })).v)();
    return createHmac('sha256', await this.secret).update('d:' + token).digest('base64url');
  }

  private async load(req: Request, token: string) {
    const d = await this.db.delivery.findUnique({ where: { token }, include: { versions: { include: { notes: true }, orderBy: { number: 'asc' } } } });
    if (!d || (d.expiresAt && d.expiresAt < new Date())) throw fail(404, 'This link has expired or was turned off');
    const unlocked = !d.pass || (req.headers.cookie ?? '').includes(`hd_${d.token}=${await this.sig(d.token)}`);
    return { d, unlocked };
  }

  private async open(req: Request, token: string) {
    const { d, unlocked } = await this.load(req, token);
    if (!unlocked) throw fail(401, 'Enter the password first');
    return d;
  }

  @Get(':token')
  async view(@Param('token') token: string, @Req() req: Request, @Res() res: Response) {
    let loaded;
    try { loaded = await this.load(req, token); } catch (e: any) {
      return html(res, 404, page(this.brand(), 'Link not available', `<main><h1>Link not available</h1><p class="meta">${esc(e.message)}. Ask the person who sent it for a new one.</p></main>`));
    }
    const { d, unlocked } = loaded, b = this.brand();
    if (!unlocked) {
      const sent = req.query.code === 'sent', canMail = this.email.configured() && (d.recipients as string[]).length > 0;
      return html(res, 401, page(b, d.title, `<main class="lock" style="flex-direction:column;gap:16px"><form method="post" action="/d/${esc(d.token)}"><span class="who">${mark(b)}${esc(b.name)}</span>
      <div style="display:flex;flex-direction:column;gap:8px"><h1>${esc(d.title)}</h1><p>${sent ? 'If your address got this delivery, a six-digit code is on its way. It works for 15 minutes.' : `Enter the password from your email or from ${esc(b.name)}.`}</p></div>
      ${sent ? '<label>Code from the email<input name="code" required autofocus inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}"></label>' : '<label>Password<input type="password" name="password" required autofocus autocomplete="current-password"></label>'}<button>Open</button></form>
      ${canMail && !sent ? `<form method="post" action="/d/${esc(d.token)}/code" style="background:none;border:0;box-shadow:none;padding:0 40px;gap:10px"><label>No password? Get a one-time code by email<input type="email" name="email" required autocomplete="email" placeholder="you@company.com"></label><button class="ghost">Email me a code</button></form>` : ''}</main>`, { bare: true }));
    }
    if (!d.openedAt) await this.db.delivery.update({ where: { id: d.id }, data: { openedAt: new Date() } });
    const ids = [...new Set(d.versions.flatMap((v) => v.assetIds as string[]))];
    const assets = await this.db.asset.findMany({ where: { id: { in: ids } }, select: { id: true, fileName: true, duration: true, hasProxy: true, hasPoster: true, size: true } });
    const state = { token: d.token, title: d.title, download: d.download, downloadsOpen: this.downloadsOpen(d), afterApproval: d.download && d.downloadAfterApproval, watermark: d.watermark,
      assets: assets.map((a) => ({ ...a, size: Number(a.size) })),
      versions: d.versions.map((v) => ({ id: v.id, number: v.number, note: v.note, assetIds: v.assetIds, decision: v.decision, decidedBy: v.decidedBy,
        decisionNote: v.decisionNote, decidedAt: v.decidedAt, notes: v.notes.map((n) => ({ id: n.id, assetId: n.assetId, author: n.authorName, team: !!n.authorId, body: n.body, timecode: n.timecode, at: n.createdAt })) })) };
    const json = JSON.stringify(state).replace(/</g, '\\u003c');
    html(res, 200, page(b, d.title, `<style>${CSS}</style><main><h1>${esc(d.title)}</h1>${d.message ? `<p class="msg">${esc(d.message)}</p>` : '<p class="meta"></p>'}
      <div id="app"></div></main><script type="application/json" id="state">${json}</script><script>${CLIENT}</script>`, { until: d.expiresAt }));
  }

  @Post(':token') @HttpCode(303)
  async unlock(@Param('token') token: string, @Body() b: { password?: unknown }, @Req() req: Request, @Res() res: Response) {
    const { d } = await this.load(req, token);
    const code = String((b as { code?: unknown })?.code ?? '');
    const byCode = !!code && !!d.codeHash && !!d.codeUntil && d.codeUntil > new Date() && checkPassword(code, d.codeHash);
    if (byCode) await this.db.delivery.update({ where: { id: d.id }, data: { codeHash: null, codeUntil: null } });
    if (d.pass && (byCode || checkPassword(String(b?.password ?? ''), d.pass))) {
      res.writeHead(303, { location: `/d/${d.token}`, 'set-cookie': `hd_${d.token}=${await this.sig(d.token)}; Path=/d/${d.token}; HttpOnly; SameSite=Lax; Max-Age=604800` }).end();
    } else res.writeHead(303, { location: `/d/${d.token}` }).end();
  }

  /** Emails a one-time code to a recipient of this delivery. Same answer for any address, so it can't be used to guess who got it. */
  @Post(':token/code') @HttpCode(303)
  async code(@Param('token') token: string, @Body() b: { email?: unknown }, @Req() req: Request, @Res() res: Response) {
    const { d } = await this.load(req, token);
    const to = String(b?.email ?? '').trim().toLowerCase(), recent = d.codeUntil && +d.codeUntil - Date.now() > 14 * 60_000;
    if (d.pass && !recent && (d.recipients as string[]).includes(to) && this.email.configured()) {
      const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
      await this.db.delivery.update({ where: { id: d.id }, data: { codeHash: hashPassword(code), codeUntil: new Date(Date.now() + 15 * 60_000) } });
      await this.email.send(to, 'code', { title: d.title, code }).catch((e) => console.warn('code not sent:', e?.message ?? e));
    }
    res.writeHead(303, { location: `/d/${d.token}?code=sent` }).end();
  }

  @Get(':token/a/:id/:file')
  async file(@Param('token') token: string, @Param('id') id: string, @Param('file') f: string, @Req() req: Request, @Res() res: Response) {
    const d = await this.open(req, token);
    if (!d.versions.some((v) => (v.assetIds as string[]).includes(id))) throw fail(404, 'Not in this delivery');
    if (f === 'poster.jpg') return sendFile(req, res, posterPath(config, id), { cache: true });
    if (f === 'proxy.mp4') return sendFile(req, res, proxyPath(config, id));
    if (f === 'original' && this.downloadsOpen(d)) {
      const a = await this.db.asset.findUnique({ where: { id } });
      if (a) return sendFile(req, res, join(config.library, a.relPath), { download: a.fileName });
    }
    throw fail(403, 'Not allowed for this link');
  }

  @Post(':token/notes') @HttpCode(200)
  async note(@Param('token') token: string, @Req() req: Request, @Body() b: Record<string, unknown>) {
    const d = await this.open(req, token);
    const v = d.versions.find((x) => x.id === b.versionId), name = str(b.name, 80)?.trim(), body = str(b.body, 4000)?.trim();
    if (!v || typeof b.assetId !== 'string' || !(v.assetIds as string[]).includes(b.assetId)) throw fail(404, 'Clip not in this version');
    if (!name) throw fail(400, 'Tell us your name');
    if (!body) throw fail(400, 'Write your note first');
    const n = await this.db.deliveryNote.create({ data: { versionId: v.id, assetId: b.assetId, authorName: name, body,
      timecode: b.timecode == null ? null : Math.max(0, Number(b.timecode) || 0) } });
    this.events.emit(Events.deliveryNote, { deliveryId: d.id, projectId: d.projectId, versionId: v.id, assetId: b.assetId, name });
    return { id: n.id, assetId: n.assetId, author: n.authorName, team: false, body: n.body, timecode: n.timecode, at: n.createdAt };
  }

  @Post(':token/decision') @HttpCode(200)
  async decide(@Param('token') token: string, @Req() req: Request, @Body() b: Record<string, unknown>) {
    const d = await this.open(req, token);
    const v = d.versions.find((x) => x.id === b.versionId), name = str(b.name, 80)?.trim();
    if (!v) throw fail(404, 'Version not found');
    if (v.number !== Math.max(...d.versions.map((x) => x.number))) throw fail(409, 'A newer version is waiting for you');
    if (b.decision !== 'approved' && b.decision !== 'changes') throw fail(400, 'Approve or ask for changes');
    if (!name) throw fail(400, 'Tell us your name');
    const note = str(b.note, 2000)?.trim() ?? '';
    await this.db.$transaction([
      this.db.deliveryVersion.update({ where: { id: v.id }, data: { decision: b.decision, decidedBy: name, decisionNote: note, decidedAt: new Date() } }),
      this.db.delivery.update({ where: { id: d.id }, data: { status: b.decision } }),
    ]);
    this.events.emit(Events.deliveryDecision, { deliveryId: d.id, projectId: d.projectId, versionId: v.id, decision: b.decision, name, note });
    return { decision: b.decision, decidedBy: name, decisionNote: note };
  }
}

/** The client page's script: versions, player with clip strip, notes at the current time, approve / request changes. */
const CLIENT = `(() => {
const S = JSON.parse(document.getElementById('state').textContent), app = document.getElementById('app');
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';');
const clock = (s) => { s = Math.max(0, s || 0); const m = Math.floor(s / 60); return m + ':' + String(Math.floor(s % 60)).padStart(2, '0'); };
const size = (n) => { if (!n) return ''; const u = ['B', 'KB', 'MB', 'GB', 'TB']; const i = Math.min(4, Math.floor(Math.log(n) / Math.log(1024))); return (n / 1024 ** i).toFixed(i > 1 ? 1 : 0) + ' ' + u[i]; };
const STATE = { approved: 'approved', changes: 'changes requested' };
let vi = S.versions.length - 1, ai = 0, name = localStorage.getItem('hangar.reviewer') || '';
const A = (id) => S.assets.find((a) => a.id === id) || { id, fileName: 'Clip' };
const base = '/d/' + S.token;
async function post(path, body) {
  const r = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const out = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(out.error || out.message || 'Something went wrong');
  return out;
}
// The reviewer's name, asked once in a modal (no browser prompt) and kept in localStorage. Resolves to '' when cancelled.
const who = document.body.appendChild(document.createElement('dialog'));
who.innerHTML = '<form method="dialog"><div><h2>Your name</h2><p>So the team knows who wrote this.</p></div><input name="n" autocomplete="name" required aria-label="Your name">'
  + '<div class="row"><button value="ok">Continue</button><button class="ghost" value="" formnovalidate>Cancel</button></div></form>';
function askName() {
  if (name) return Promise.resolve(name);
  return new Promise((done) => {
    who.onclose = () => { const n = who.returnValue === 'ok' ? who.querySelector('input').value.trim() : ''; if (n) { name = n; localStorage.setItem('hangar.reviewer', n); } done(name); };
    who.returnValue = ''; who.showModal(); who.querySelector('input').focus();
  });
}
function draw() {
  const v = S.versions[vi], ids = v.assetIds, a = A(ids[Math.min(ai, ids.length - 1)]), latest = vi === S.versions.length - 1;
  const notes = v.notes.filter((n) => n.assetId === a.id);
  app.innerHTML = (S.versions.length > 1 ? '<nav class="tabs" aria-label="Versions">' + S.versions.map((x, i) => '<a href="#" data-v="' + i + '" aria-current="' + (i === vi) + '">Version ' + x.number + (STATE[x.decision] ? ', ' + STATE[x.decision] : i === S.versions.length - 1 ? ', waiting for you' : '') + '</a>').join('') + '</nav>' : '')
    + '<div class="dl"><section><div class="player" style="position:relative">' + (S.watermark && S.versions[S.versions.length - 1].decision !== 'approved' ? '<span class="wm" style="z-index:1">' + esc(name || 'Preview') + ' · ' + new Date().toLocaleDateString() + '</span>' : '') + (a.hasProxy ? '<video id="v" controls playsinline preload="metadata" src="' + base + '/a/' + a.id + '/proxy.mp4"' + (a.hasPoster ? ' poster="' + base + '/a/' + a.id + '/poster.jpg"' : '') + '></video>' : '<p class="meta">This clip is still being prepared.</p>') + '</div>'
    + '<div class="row" style="justify-content:space-between;margin-top:10px"><b>' + esc(a.fileName) + '</b>' + (S.downloadsOpen ? '<a href="' + base + '/a/' + a.id + '/original" download>Download</a>' : '') + '</div>'
    + (ids.length > 1 ? '<div class="clips">' + ids.map((id, i) => '<a href="#" data-a="' + i + '" aria-current="' + (id === a.id) + '"><img alt="" src="' + base + '/a/' + id + '/poster.jpg">' + esc(A(id).fileName) + '</a>').join('') + '</div>' : '')
    + (v.note ? '<p class="msg" style="margin-top:16px">' + esc(v.note) + '</p>' : '') + '</section>'
    + '<aside class="side">' + (v.decision ? '<div class="decided ' + v.decision + '">' + (v.decision === 'approved' ? 'Approved' : 'Changes requested') + ' by ' + esc(v.decidedBy) + (v.decisionNote ? ': ' + esc(v.decisionNote) : '') + '</div>'
      : latest ? '<div class="box"><h2>Your decision on version ' + v.number + '</h2><textarea id="dnote" placeholder="Optional note for the team"></textarea><div class="row"><button id="approve">Approve</button><button class="ghost" id="changes">Request changes</button></div><p class="meta" id="derr" style="margin:0"></p></div>' : '')
    + (S.download ? '<div class="box"><h2>Files</h2>' + ids.map((id) => '<div class="file"><span><b>' + esc(A(id).fileName) + '</b><small class="n">' + size(A(id).size) + '</small></span>' + (S.downloadsOpen ? '<a href="' + base + '/a/' + id + '/original" download>Download</a>' : '<span class="meta" style="margin:0">After approval</span>') + '</div>').join('') + (S.afterApproval && !S.downloadsOpen ? '<p class="meta" style="margin:0">Downloads unlock when you approve the newest version.</p>' : '') + '</div>' : '')
    + '<div class="box"><h2>Notes on this clip</h2>' + (notes.length ? notes.map((n) => '<div class="note"><b>' + esc(n.author) + '</b>' + (n.team ? ' <span class="team">team</span>' : '') + (n.timecode != null ? ' <button class="tc" data-seek="' + n.timecode + '">' + clock(n.timecode) + '</button>' : '') + '<div>' + esc(n.body) + '</div></div>').join('') : '<p class="meta" style="margin:0">Pause where something should change and leave a note.</p>')
    + '<form id="nf" style="display:flex;flex-direction:column;gap:8px"><textarea name="body" placeholder="Your note" required></textarea><label style="flex-direction:row;align-items:center;gap:8px;font-weight:400"><input type="checkbox" name="at" checked style="height:auto"> At <span id="now">0:00</span></label><button>Add note</button><p class="meta" id="nerr" style="margin:0"></p></form></div></aside></div>';
  const vid = document.getElementById('v');
  if (vid) vid.ontimeupdate = () => { document.getElementById('now').textContent = clock(vid.currentTime); };
  document.getElementById('nf').onsubmit = async (e) => {
    e.preventDefault(); const f = new FormData(e.target); if (!(await askName())) return;
    try { const n = await post('/notes', { versionId: v.id, assetId: a.id, name, body: f.get('body'), timecode: f.get('at') && vid ? vid.currentTime : null }); v.notes.push(n); draw(); }
    catch (err) { document.getElementById('nerr').textContent = err.message; }
  };
  const decide = async (decision) => { if (!(await askName())) return;
    try { Object.assign(v, await post('/decision', { versionId: v.id, decision, name, note: document.getElementById('dnote').value })); draw(); }
    catch (err) { document.getElementById('derr').textContent = err.message; } };
  const ap = document.getElementById('approve'); if (ap) { ap.onclick = () => decide('approved'); document.getElementById('changes').onclick = () => decide('changes'); }
}
app.addEventListener('click', (e) => {
  const t = e.target.closest('[data-v],[data-a],[data-seek]'); if (!t) return; e.preventDefault();
  if (t.dataset.v) { vi = Number(t.dataset.v); ai = 0; draw(); }
  else if (t.dataset.a) { ai = Number(t.dataset.a); draw(); }
  else { const vid = document.getElementById('v'); if (vid) { vid.currentTime = Number(t.dataset.seek); vid.play().catch(() => {}); } }
});
draw();
})();`;
