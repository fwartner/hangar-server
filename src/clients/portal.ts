import { Body, Controller, Get, Injectable, Param, Post, Res } from '@nestjs/common';
import type { Response } from 'express';
import { randomBytes } from 'node:crypto';
import { Public } from '../auth/auth.guard';
import { sha } from '../auth/passwords';
import { EmailService } from '../email/email.service';
import { DbService } from '../prisma/db.service';
import { SettingsService } from '../settings/settings.service';
import { type Brand, esc, html, longDay, mark, page } from '../shares/public.controller';

const DAYS = 30;
const STATUS: Record<string, [string, string]> = { sent: ['Waiting for your review', 'wait'], approved: ['Approved', 'ok'], changes: ['Changes requested', 'wait'] };
const CSS = `<style>.portal{display:flex;flex-direction:column;gap:8px;max-width:760px}.portal a.item{display:flex;align-items:center;gap:16px;padding:12px 16px;border:1px solid var(--line);border-radius:3px;background:var(--surface);text-decoration:none;color:var(--text)}
.portal a.item:hover{border-color:var(--accent)}.portal .t{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}.portal b{font-weight:600}.portal small{color:var(--dim);font:400 11px/1.6 var(--mono)}
.portal .st{font:400 11px/1.4 var(--mono);text-transform:uppercase;letter-spacing:.06em;white-space:nowrap}.portal .st.ok{color:var(--ok)}.portal h2{font:400 11px/1.4 var(--mono);text-transform:uppercase;letter-spacing:.06em;color:var(--dim);margin:24px 0 4px}</style>`;

@Injectable()
export class PortalService {
  constructor(private readonly db: DbService, private readonly email: EmailService, private readonly settings: SettingsService) {}

  /** A fresh link for the client's contact, by email. Asked for on the public page: at most one a minute per client. */
  async sendLink(c: { id: string; name: string; email: string }, throttle = false) {
    if (throttle && await this.db.portalLink.findFirst({ where: { clientId: c.id, createdAt: { gt: new Date(Date.now() - 60_000) } } })) return;
    const token = randomBytes(32).toString('base64url');
    await this.db.portalLink.create({ data: { hash: sha(token), clientId: c.id, expiresAt: new Date(Date.now() + DAYS * 864e5) } });
    await this.db.portalLink.deleteMany({ where: { expiresAt: { lt: new Date() } } });
    await this.email.send(c.email, 'portal', { client: c.name, link: `${this.settings.get('workspace.publicUrl')}/p/${token}` });
  }

  brand = (): Brand => ({ name: this.settings.get('workspace.name'), accent: this.settings.get('workspace.accentColor'),
    address: this.settings.get('workspace.businessAddress'), logo: this.settings.get('workspace.logo') });
}

/** The client portal: /p asks for the contact's email, /p/:token lists every delivery sent for the client. No account needed. */
@Public() @Controller('p')
export class PortalController {
  constructor(private readonly db: DbService, private readonly portal: PortalService) {}

  private ask(res: Response, note = '') {
    const b = this.portal.brand();
    return html(res, 200, page(b, 'Your deliveries', `<main class="lock"><form method="post" action="/p"><span class="who">${mark(b)}${esc(b.name)}</span>
      <div style="display:flex;flex-direction:column;gap:8px"><h1>Your deliveries</h1><p>${note || `Enter the email address ${esc(b.name)} has for you. We send you a link that opens every delivery for your company.`}</p></div>
      ${note ? '' : '<label>Email<input type="email" name="email" required autofocus autocomplete="email"></label><button>Send me a link</button>'}</form></main>`));
  }

  @Get()
  form(@Res() res: Response) { return this.ask(res); }

  /** Same answer whether or not the address has access, so the page tells nobody who the clients are. */
  @Post()
  async request(@Body() b: { email?: unknown }, @Res() res: Response) {
    const email = String(b?.email ?? '').trim().toLowerCase();
    if (email.includes('@')) {
      const clients = await this.db.client.findMany({ where: { portal: true, email: { equals: email, mode: 'insensitive' } } });
      for (const c of clients) await this.portal.sendLink(c, true).catch((e) => console.warn('portal link not sent:', e?.message ?? e));
    }
    return this.ask(res, 'If this address has access, a link is on its way. It works for 30 days.');
  }

  @Get(':token')
  async view(@Param('token') token: string, @Res() res: Response) {
    const b = this.portal.brand();
    const link = await this.db.portalLink.findUnique({ where: { hash: sha(token) }, include: { client: true } });
    if (!link || link.expiresAt < new Date() || !link.client.portal) {
      return html(res, 404, page(b, 'Link not available', `<main><h1>This link has expired</h1><p class="meta">Ask for a new one: <a href="/p">open the portal</a> and enter your email address.</p></main>`));
    }
    const c = link.client;
    const all = await this.db.project.findMany({ where: { clientId: c.id }, select: { id: true, name: true }, orderBy: { name: 'asc' } });
    const ds = await this.db.delivery.findMany({ where: { sentAt: { not: null }, projectId: { in: all.map((p) => p.id) }, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
      include: { versions: { select: { number: true } } }, orderBy: { sentAt: 'desc' } });
    const projects = all.filter((p) => ds.some((d) => d.projectId === p.id));
    const items = projects.map((p) => `<h2>${esc(p.name)}</h2>${ds.filter((d) => d.projectId === p.id).map((d) => {
      const [label, cls] = STATUS[d.status] ?? ['Sent', 'wait'], v = d.versions.length;
      return `<a class="item" href="/d/${esc(d.token)}"><span class="t"><b>${esc(d.title)}</b><small>Sent ${longDay(d.sentAt!)}${v > 1 ? `, ${v} versions` : ''}${d.pass ? ', password protected' : ''}</small></span><span class="st ${cls}">${label}</span></a>`;
    }).join('')}`).join('');
    return html(res, 200, page(b, `Deliveries for ${c.name}`, `${CSS}<main><h1>Deliveries for ${esc(c.name)}</h1><p class="meta">Everything ${esc(b.name)} sent you. Open one to watch, leave notes and approve.</p>
      <div class="portal">${items || '<p class="meta">Nothing delivered yet. You get an email when something is ready.</p>'}</div></main>`));
  }
}
