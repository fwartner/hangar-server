import { Global, Injectable, Module } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { fail } from '../common/util';
import { Events } from '../events';
import { DbService } from '../prisma/db.service';
import { SettingsService } from '../settings/settings.service';
import { type Mail, sendPostmark, sendSmtp } from './mailer';

const T = {
  en: {
    test: ['Hangar test email', 'Email from {name} works.\n\nSent with {provider} to {to}.'],
    invite: ['You have been invited to {name}', 'An account on {name} was created for you ({to}).\n\nSign in: {url}\nYour admin gives you the temporary password; you set your own after the first sign-in.'],
    share: ['Share link: {shoot}', 'Your share link for "{shoot}":\n\n{link}'],
    deleted: ['Footage deleted: {label}', '{who} moved "{label}" to the Trash.\n\nIt can be restored until it is removed for good: {url}'],
    failed: ['Import failed: {file}', 'Hangar could not import {file}:\n\n{error}\n\nServer page: {url}'],
  },
  de: {
    test: ['Hangar Test-E-Mail', 'E-Mail von {name} funktioniert.\n\nGesendet mit {provider} an {to}.'],
    invite: ['Einladung zu {name}', 'Für dich wurde ein Konto bei {name} angelegt ({to}).\n\nAnmelden: {url}\nDas vorläufige Passwort bekommst du von deinem Admin; nach der ersten Anmeldung legst du dein eigenes fest.'],
    share: ['Freigabe-Link: {shoot}', 'Dein Freigabe-Link für „{shoot}“:\n\n{link}'],
    deleted: ['Material gelöscht: {label}', '{who} hat „{label}“ in den Papierkorb verschoben.\n\nWiederherstellen ist möglich, bis es endgültig entfernt wird: {url}'],
    failed: ['Import fehlgeschlagen: {file}', 'Hangar konnte {file} nicht importieren:\n\n{error}\n\nServer-Seite: {url}'],
  },
} as const;
type Template = keyof typeof T.en;

/** Sends mail with the provider from the settings and turns domain events into notifications. */
@Injectable()
export class EmailService {
  constructor(private readonly settings: SettingsService, private readonly db: DbService) {}

  configured() {
    const s = this.settings, p = s.get('email.provider');
    if (!s.get('email.fromAddress')) return false;
    return p === 'postmark' ? !!s.get('email.postmarkToken') : p === 'smtp' ? !!s.get('email.smtpHost') : false;
  }

  /** Mail in the workspace's email language from a template. Throws when email is not configured or sending fails. */
  async send(to: string, template: Template, vars: Record<string, string> = {}) {
    const s = this.settings;
    if (!this.configured()) throw fail(400, 'Email is not configured: pick a provider and fill in its settings and a from address');
    const name = s.get('workspace.name'), url = `${s.get('workspace.publicUrl')}/admin`;
    const all: Record<string, string> = { name, url, to, provider: s.get('email.provider'), ...vars };
    const fill = (t: string) => t.replace(/\{(\w+)\}/g, (_, k) => all[k] ?? '');
    const [subject, body] = T[s.get('workspace.emailLanguage')][template];
    const address = s.get('workspace.businessAddress');
    const mail: Mail = { to, subject: fill(subject), text: fill(body) + `\n\n-- \n${name}${address ? `\n${address}` : ''}\n` };
    const from = { address: s.get('email.fromAddress'), name: s.get('email.senderName') || name };
    if (s.get('email.provider') === 'postmark') await sendPostmark(s.get('email.postmarkToken'), from, mail);
    else await sendSmtp({ host: s.get('email.smtpHost'), port: s.get('email.smtpPort'), user: s.get('email.smtpUser'), password: s.get('email.smtpPassword') }, from, mail);
  }

  private notify(kind: 'share.created' | 'trash.deleted' | 'import.failed') {
    return this.configured() && (this.settings.get('email.notifications') as string[]).includes(kind);
  }
  private async admins() { return this.db.user.findMany({ where: { role: 'admin', active: true }, select: { email: true } }); }
  private quietly(p: Promise<unknown>) { p.catch((e) => console.warn('email not sent:', e?.message ?? e)); }

  @OnEvent(Events.userInvited)
  invited(e: { email: string }) {
    if (this.configured() && this.settings.get('team.invitesEnabled')) this.quietly(this.send(e.email, 'invite'));
  }

  @OnEvent(Events.shareCreated)
  shared(e: { token: string; shootId: string; userId: string }) {
    if (!this.notify('share.created')) return;
    this.quietly((async () => {
      const [u, shoot] = await Promise.all([this.db.user.findUnique({ where: { id: e.userId } }), this.db.shoot.findUnique({ where: { id: e.shootId } })]);
      if (u) await this.send(u.email, 'share', { shoot: shoot?.name ?? '', link: `${this.settings.get('workspace.publicUrl')}/s/${e.token}` });
    })());
  }

  @OnEvent(Events.itemDeleted)
  deleted(e: { trashId: string; userId: string }) {
    if (!this.notify('trash.deleted')) return;
    this.quietly((async () => {
      const [t, u] = await Promise.all([this.db.trash.findUnique({ where: { id: e.trashId } }), this.db.user.findUnique({ where: { id: e.userId } })]);
      for (const a of await this.admins()) await this.send(a.email, 'deleted', { label: t?.label ?? '', who: u?.name ?? 'Someone' });
    })());
  }

  @OnEvent(Events.importFailed)
  failed(e: { path: string; error: string }) {
    if (!this.notify('import.failed')) return;
    this.quietly((async () => {
      for (const a of await this.admins()) await this.send(a.email, 'failed', { file: e.path.split('/').pop() ?? e.path, error: e.error });
    })());
  }
}

@Global()
@Module({ providers: [EmailService], exports: [EmailService] })
export class EmailModule {}
