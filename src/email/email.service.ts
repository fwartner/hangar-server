import { Global, Injectable, Module } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { fail } from '../common/util';
import { Events } from '../events';
import { DbService } from '../prisma/db.service';
import { SettingsService } from '../settings/settings.service';
import { type Brand, type Content, renderHtml, renderText } from './layout';
import { type Mail, sendPostmark, sendSmtp } from './mailer';
import { DIGEST_GROUPS, type DigestGroup, digestDue, type PersonalKind, prefsOf, wantsNow } from './prefs';

type Tpl = { subject: string; heading: string; paragraphs: string[]; button?: [label: string, urlVar: string]; footnote?: string };
const T: Record<'en' | 'de', Record<'test' | 'invite' | 'share' | 'deleted' | 'failed' | 'mention' | 'delivery' | 'decision' | 'task' | 'callsheet' | 'reminder' | 'code' | 'digest' | 'portal', Tpl>> = {
  en: {
    portal: { subject: 'Your deliveries from {name}', heading: 'Your deliveries', paragraphs: ['Everything {name} delivered for {client}, in one place.', 'The link works for 30 days. After that, ask for a new one on the page.'], button: ['Open your deliveries', 'link'], footnote: 'You get this because a link was asked for {to}. If that wasn\'t you, you can ignore it.' },
    test: { subject: 'Test email from {name}', heading: 'Email works', paragraphs: ['This is a test from {name}. It was sent with {providerLabel} to {to}.', 'Invitations, share links and alerts will arrive like this.'] },
    invite: { subject: 'You have been invited to {name}', heading: 'Welcome to {name}', paragraphs: ['An account was created for you ({to}).', 'Your admin gives you a temporary password. After the first sign-in you choose your own.'], button: ['Sign in', 'url'] },
    share: { subject: 'Share link for {shoot}', heading: 'Your share link is ready', paragraphs: ['Anyone with this link can watch "{shoot}". Send it to your client or keep it for later.'], button: ['Open share page', 'link'] },
    deleted: { subject: 'Moved to Trash: {label}', heading: 'Footage moved to the Trash', paragraphs: ['{who} moved "{label}" to the Trash.', 'You can restore it until it is removed for good.'], button: ['Open Trash', 'url'], footnote: 'You get this because you are an admin.' },
    failed: { subject: 'Import failed: {file}', heading: 'An import failed', paragraphs: ['Hangar could not import {file}.', '{error}'], button: ['Open server page', 'url'], footnote: 'You get this because you are an admin.' },
    digest: { subject: 'Your day in {name}: {summary}', heading: 'What happened since {since}', paragraphs: ['{lines}', 'Change what the digest covers under Account in Hangar.'], button: ['Open Activity', 'url'] },
    reminder: { subject: 'Reminder: {title} is waiting for you', heading: '{title} is still waiting for you', paragraphs: ['{message}', 'It only takes a few minutes: watch it, leave notes where something should change, and approve or ask for changes.'], button: ['Watch and review', 'link'], footnote: 'Sent by {name}. You get one reminder.' },
    code: { subject: 'Your code for {title}: {code}', heading: '{code}', paragraphs: ['Enter this code on the page to open {title}.', 'It works once, for 15 minutes. If you didn\'t ask for it, you can ignore this email.'], footnote: 'Sent by {name}.' },
    delivery: { subject: '{title} is ready for your review', heading: '{title}', paragraphs: ['{message}', 'Watch it, leave notes at the exact moment, and approve or ask for changes on the page.'], button: ['Watch and review', 'link'], footnote: 'Sent by {name}.' },
    decision: { subject: '{who} {verb} {title}', heading: '{who} {verb} version {version}', paragraphs: ['{title}', '{note}'], button: ['Open the delivery', 'url'], footnote: 'You get this because you created this delivery.' },
    callsheet: { subject: 'Call sheet: {title}, {date}', heading: '{title}', paragraphs: ['{date}{call}', '{location}', '{role}', '{notes}'], button: ['Open the call sheet', 'url'], footnote: 'You get this because you are on the crew.' },
    task: { subject: 'New task: {title}', heading: '{who} gave you a task', paragraphs: ['{title}', '{project}{due}'], button: ['Open the board', 'url'], footnote: 'You get this because a task in Hangar is assigned to you.' },
    mention: { subject: '{who} mentioned you on {clip}', heading: '{who} mentioned you', paragraphs: ['On {clip} in "{shoot}"{at}:', '{body}'], button: ['Open the clip', 'link'], footnote: 'You get this because someone mentioned you in Hangar.' },
  },
  de: {
    portal: { subject: 'Deine Lieferungen von {name}', heading: 'Deine Lieferungen', paragraphs: ['Hier findest du alles, was {name} für {client} geliefert hat, an einem Ort.', 'Der Link funktioniert 30 Tage. Danach kannst du auf der Seite einen neuen anfordern.'], button: ['Lieferungen öffnen', 'link'], footnote: 'Du bekommst diese E-Mail, weil ein Link für {to} angefordert wurde. Warst du das nicht, kannst du sie ignorieren.' },
    test: { subject: 'Test-E-Mail von {name}', heading: 'E-Mail funktioniert', paragraphs: ['Das ist ein Test von {name}. Gesendet mit {providerLabel} an {to}.', 'Einladungen, Freigabe-Links und Hinweise kommen so bei dir an.'] },
    invite: { subject: 'Einladung zu {name}', heading: 'Willkommen bei {name}', paragraphs: ['Für dich wurde ein Konto angelegt ({to}).', 'Das vorläufige Passwort bekommst du von deinem Admin. Nach der ersten Anmeldung legst du dein eigenes fest.'], button: ['Anmelden', 'url'] },
    share: { subject: 'Freigabe-Link für {shoot}', heading: 'Dein Freigabe-Link ist bereit', paragraphs: ['Mit diesem Link kann jede Person „{shoot}“ ansehen. Schick ihn an deine Kundschaft oder heb ihn auf.'], button: ['Freigabe öffnen', 'link'] },
    deleted: { subject: 'In den Papierkorb verschoben: {label}', heading: 'Material im Papierkorb', paragraphs: ['{who} hat „{label}“ in den Papierkorb verschoben.', 'Du kannst es wiederherstellen, bis es endgültig entfernt wird.'], button: ['Papierkorb öffnen', 'url'], footnote: 'Du bekommst diese E-Mail, weil du Admin bist.' },
    failed: { subject: 'Import fehlgeschlagen: {file}', heading: 'Ein Import ist fehlgeschlagen', paragraphs: ['Hangar konnte {file} nicht importieren.', '{error}'], button: ['Server-Seite öffnen', 'url'], footnote: 'Du bekommst diese E-Mail, weil du Admin bist.' },
    digest: { subject: 'Dein Tag in {name}: {summary}', heading: 'Was seit {since} passiert ist', paragraphs: ['{lines}', 'Was die Zusammenfassung enthält, änderst du unter Konto in Hangar.'], button: ['Aktivität öffnen', 'url'] },
    reminder: { subject: 'Erinnerung: {title} wartet auf dich', heading: '{title} wartet noch auf dich', paragraphs: ['{message}', 'Es dauert nur ein paar Minuten: anschauen, Notizen an der richtigen Stelle hinterlassen und freigeben oder Änderungen wünschen.'], button: ['Ansehen und prüfen', 'link'], footnote: 'Gesendet von {name}. Du bekommst nur eine Erinnerung.' },
    code: { subject: 'Dein Code für {title}: {code}', heading: '{code}', paragraphs: ['Gib diesen Code auf der Seite ein, um {title} zu öffnen.', 'Er gilt einmal, für 15 Minuten. Wenn du ihn nicht angefordert hast, ignoriere diese E-Mail.'], footnote: 'Gesendet von {name}.' },
    delivery: { subject: '{title} ist bereit zur Abnahme', heading: '{title}', paragraphs: ['{message}', 'Schau es dir an, hinterlasse Notizen an der genauen Stelle und gib frei oder wünsche Änderungen.'], button: ['Ansehen und prüfen', 'link'], footnote: 'Gesendet von {name}.' },
    decision: { subject: '{who} {verb} {title}', heading: '{who} {verb} Version {version}', paragraphs: ['{title}', '{note}'], button: ['Lieferung öffnen', 'url'], footnote: 'Du bekommst diese E-Mail, weil du diese Lieferung angelegt hast.' },
    callsheet: { subject: 'Dispo: {title}, {date}', heading: '{title}', paragraphs: ['{date}{call}', '{location}', '{role}', '{notes}'], button: ['Dispo öffnen', 'url'], footnote: 'Du bekommst diese E-Mail, weil du im Team für diesen Drehtag bist.' },
    task: { subject: 'Neue Aufgabe: {title}', heading: '{who} hat dir eine Aufgabe gegeben', paragraphs: ['{title}', '{project}{due}'], button: ['Board öffnen', 'url'], footnote: 'Du bekommst diese E-Mail, weil dir in Hangar eine Aufgabe zugewiesen wurde.' },
    mention: { subject: '{who} hat dich bei {clip} erwähnt', heading: '{who} hat dich erwähnt', paragraphs: ['Bei {clip} in „{shoot}“{at}:', '{body}'], button: ['Clip öffnen', 'link'], footnote: 'Du bekommst diese E-Mail, weil dich jemand in Hangar erwähnt hat.' },
  },
};
type Template = keyof typeof T.en;
const PROVIDER_LABEL: Record<string, string> = { postmark: 'Postmark', smtp: 'SMTP' };

/** Subject, HTML and text for a template; pure, so tests can call it. */
export function compose(template: Template, lang: string, brand: Brand, vars: Record<string, string>): Omit<Mail, 'to'> {
  const t = T[lang === 'de' ? 'de' : 'en'][template];
  const fill = (s: string) => s.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? '');
  const content: Content = { heading: fill(t.heading), paragraphs: t.paragraphs.map(fill).filter(Boolean), footnote: t.footnote,
    button: t.button && vars[t.button[1]] ? { label: t.button[0], url: vars[t.button[1]] } : undefined };
  return { subject: fill(t.subject), text: renderText(brand, content), html: renderHtml(brand, content, lang) };
}

/** Sends mail with the provider from the settings and turns domain events into notifications. */
@Injectable()
export class EmailService {
  private readonly sweep: NodeJS.Timeout;
  constructor(private readonly settings: SettingsService, private readonly db: DbService) {
    this.sweep = setInterval(() => { this.db.emailLog.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - 90 * 864e5) } } }).catch(() => {}); this.remind().catch((e) => console.warn('delivery reminders:', e?.message ?? e)); this.digests().catch((e) => console.warn('digests:', e?.message ?? e)); }, 600_000);
    this.sweep.unref();
  }
  onModuleDestroy() { clearInterval(this.sweep); }

  /** One reminder per delivery when nobody opened the link within its reminder window. */
  async remind(now = new Date()) {
    if (!this.configured()) return 0;
    const due = (await this.db.delivery.findMany({ where: { sentAt: { not: null }, openedAt: null, remindedAt: null, remindDays: { not: null } } }))
      .filter((d) => +d.sentAt! + d.remindDays! * 86_400_000 <= +now && (!d.expiresAt || d.expiresAt > now));
    for (const d of due) {
      await this.db.delivery.update({ where: { id: d.id }, data: { remindedAt: now } });
      for (const to of d.recipients as string[]) await this.send(to, 'reminder', { title: d.title, message: d.message, link: `${this.settings.get('workspace.publicUrl')}/d/${d.token}` }).catch((e) => console.warn('reminder not sent:', e?.message ?? e));
    }
    return due.length;
  }

  configured() {
    const s = this.settings, p = s.get('email.provider');
    if (!s.get('email.fromAddress')) return false;
    return p === 'postmark' ? !!s.get('email.postmarkToken') : p === 'smtp' ? !!s.get('email.smtpHost') : false;
  }

  /** Mail in the workspace's email language from a template. Throws when email is not configured or sending fails. */
  async send(to: string, template: Template, vars: Record<string, string> = {}) {
    const s = this.settings;
    if (!this.configured()) throw fail(400, 'Email is not configured: pick a provider and fill in its settings and a from address');
    const name = s.get('workspace.name'), base = s.get('workspace.publicUrl'), provider = s.get('email.provider');
    const url = base ? `${base}/admin${template === 'deleted' ? '#trash' : template === 'failed' ? '#server' : template === 'digest' ? '#/activity' : ''}` : '';
    const brand: Brand = { name, logo: s.get('workspace.logo'), accent: s.get('workspace.accentColor'), address: s.get('workspace.businessAddress') };
    const mail: Mail = { to, ...compose(template, s.get('workspace.emailLanguage'), brand, { name, url, to, providerLabel: PROVIDER_LABEL[provider] ?? provider, ...vars }) };
    const from = { address: s.get('email.fromAddress'), name: s.get('email.senderName') || name };
    const log = (status: 'sent' | 'failed', error?: string) => this.db.emailLog.create({ data: { to, subject: mail.subject, template, status, error } }).catch(() => {});
    try {
      if (s.get('email.provider') === 'postmark') await sendPostmark(s.get('email.postmarkToken'), from, mail);
      else await sendSmtp({ host: s.get('email.smtpHost'), port: s.get('email.smtpPort'), user: s.get('email.smtpUser'), password: s.get('email.smtpPassword') }, from, mail);
    } catch (e: any) { await log('failed', String(e?.message ?? e).slice(0, 500)); throw e; }
    await log('sent');
  }

  /** The newest 200 emails; the sweep keeps 90 days. */
  emailLog() { return this.db.emailLog.findMany({ orderBy: { id: 'desc' }, take: 200 }); }

  notify(kind: 'share.created' | 'trash.deleted' | 'import.failed' | 'comment.mention' | 'task.assigned') {
    return this.configured() && (this.settings.get('email.notifications') as string[]).includes(kind);
  }
  private async admins() { return this.db.user.findMany({ where: { role: 'admin', active: true }, select: { email: true, prefs: true } }); }
  /** The person's own settings: kinds they turned off, and quiet hours (held for the digest). */
  private wants = (u: { prefs: unknown }, kind: PersonalKind) => wantsNow(prefsOf(u.prefs), kind, new Date());

  /** Daily digests: counts of what happened in the person's projects since the last one. Runs every 10 minutes; sends in each person's hour. */
  async digests(now = new Date()) {
    if (!this.configured()) return 0;
    let sent = 0;
    for (const u of await this.db.user.findMany({ where: { active: true }, select: { id: true, email: true, role: true, prefs: true } })) {
      const p = prefsOf(u.prefs);
      if (!digestDue(p, now)) continue;
      const since = p.lastDigestAt ? new Date(p.lastDigestAt) : new Date(+now - 86_400_000);
      const projects = u.role === 'admin' ? undefined : (await this.db.project.findMany({ where: { team: { members: { some: { userId: u.id } } } }, select: { id: true } })).map((x) => x.id);
      const items = await this.db.activity.findMany({ where: { createdAt: { gt: since }, NOT: { actorId: u.id }, ...(projects ? { projectId: { in: projects } } : {}) }, select: { kind: true } });
      await this.db.user.update({ where: { id: u.id }, data: { prefs: { ...p, lastDigestAt: now.toISOString() } } });
      const lines = p.digest.map((g: DigestGroup) => [DIGEST_GROUPS[g].label, items.filter((i) => DIGEST_GROUPS[g].match(i.kind)).length] as const).filter(([, n]) => n > 0);
      if (!lines.length) continue;
      const de = this.settings.get('workspace.emailLanguage') === 'de';
      await this.send(u.email, 'digest', { lines: lines.map(([l, n]) => `${l}: ${n}`).join('\n'), summary: `${lines.reduce((t, [, n]) => t + n, 0)} ${de ? 'Neuigkeiten' : 'updates'}`,
        since: since.toLocaleString(de ? 'de-DE' : 'en-GB', { weekday: 'long', hour: '2-digit', minute: '2-digit' }) }).catch((e) => console.warn('digest not sent:', e?.message ?? e));
      sent++;
    }
    return sent;
  }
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
      if (u && this.wants(u, 'share.created')) await this.send(u.email, 'share', { shoot: shoot?.name ?? '', link: `${this.settings.get('workspace.publicUrl')}/s/${e.token}` });
    })());
  }

  @OnEvent(Events.itemDeleted)
  deleted(e: { trashId: string; userId: string }) {
    if (!this.notify('trash.deleted')) return;
    this.quietly((async () => {
      const [t, u] = await Promise.all([this.db.trash.findUnique({ where: { id: e.trashId } }), this.db.user.findUnique({ where: { id: e.userId } })]);
      for (const a of (await this.admins()).filter((x) => this.wants(x, 'trash.deleted'))) await this.send(a.email, 'deleted', { label: t?.label ?? '', who: u?.name ?? 'Someone' });
    })());
  }

  @OnEvent(Events.commentCreated)
  mentioned(e: { commentId: string; assetId: string; shootId: string; userId: string; mentions: string[] }) {
    const to = e.mentions.filter((id) => id !== e.userId);
    if (!to.length || !this.notify('comment.mention')) return;
    this.quietly((async () => {
      const [c, a, sh, who, users] = await Promise.all([this.db.comment.findUnique({ where: { id: e.commentId } }), this.db.asset.findUnique({ where: { id: e.assetId } }),
        this.db.shoot.findUnique({ where: { id: e.shootId } }), this.db.user.findUnique({ where: { id: e.userId } }),
        this.db.user.findMany({ where: { id: { in: to }, active: true }, select: { email: true, prefs: true } })]);
      if (!c || !a) return;
      const at = c.timecode == null ? '' : ` at ${Math.floor(c.timecode / 60)}:${String(Math.floor(c.timecode % 60)).padStart(2, '0')}`;
      const link = `${this.settings.get('workspace.publicUrl')}/admin#/shoots/${e.shootId}?clip=${e.assetId}${c.timecode == null ? '' : `&t=${c.timecode}`}`;
      for (const u of users.filter((x) => this.wants(x, 'comment.mention'))) await this.send(u.email, 'mention', { who: who?.name ?? 'Someone', clip: a.fileName, shoot: sh?.name ?? '', at, body: c.body.slice(0, 600), link });
    })());
  }

  /** The client link goes to every recipient; failures are logged, the delivery still counts as sent. */
  @OnEvent(Events.deliverySent)
  deliverySent(e: { deliveryId: string }) {
    if (!this.configured()) return;
    this.quietly((async () => {
      const d = await this.db.delivery.findUnique({ where: { id: e.deliveryId } });
      if (!d) return;
      for (const to of d.recipients as string[]) await this.send(to, 'delivery', { title: d.title, message: d.message, link: `${this.settings.get('workspace.publicUrl')}/d/${d.token}` });
    })());
  }

  @OnEvent(Events.deliveryDecision)
  decided(e: { deliveryId: string; versionId: string; decision: string; name: string; note: string }) {
    if (!this.configured()) return;
    this.quietly((async () => {
      const d = await this.db.delivery.findUnique({ where: { id: e.deliveryId }, include: { versions: true } });
      const creator = d?.createdById ? await this.db.user.findUnique({ where: { id: d.createdById } }) : null;
      if (!d || !creator?.active || !this.wants(creator, 'delivery.decision')) return;
      const de = this.settings.get('workspace.emailLanguage') === 'de';
      const verb = e.decision === 'approved' ? (de ? 'hat freigegeben:' : 'approved') : (de ? 'wünscht Änderungen an' : 'asked for changes on');
      await this.send(creator.email, 'decision', { who: e.name, verb, title: d.title, note: e.note,
        version: String(d.versions.find((v) => v.id === e.versionId)?.number ?? ''), url: `${this.settings.get('workspace.publicUrl')}/admin#/deliveries/${d.id}` });
    })());
  }

  /** Call sheets go to crew members with an account, whatever their notification settings: they asked to be on set. */
  @OnEvent(Events.shootDayChanged)
  callSheet(e: { shootDayId: string; change: string; to?: string[] }) {
    if (e.change !== 'sent' || !e.to?.length || !this.configured()) return;
    this.quietly((async () => {
      const d = await this.db.shootDay.findUnique({ where: { id: e.shootDayId } });
      if (!d) return;
      const de = this.settings.get('workspace.emailLanguage') === 'de';
      const date = new Date(d.date + 'T12:00:00').toLocaleDateString(de ? 'de-DE' : 'en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
      const crew = d.crew as { userId?: string | null; role?: string; call?: string | null }[];
      for (const u of await this.db.user.findMany({ where: { id: { in: e.to }, active: true } })) {
        const me = crew.find((c) => c.userId === u.id);
        const call = me?.call ?? d.callTime;
        await this.send(u.email, 'callsheet', { title: d.title, date, call: call ? (de ? `, Call ${call}` : `, call ${call}`) : '',
          location: [d.location, d.address].filter(Boolean).join(', '), role: me?.role ? (de ? `Deine Rolle: ${me.role}` : `Your role: ${me.role}`) : '',
          notes: d.notes.slice(0, 800), url: `${this.settings.get('workspace.publicUrl')}/admin#/schedule/${d.id}` });
      }
    })());
  }

  @OnEvent(Events.taskChanged)
  taskAssigned(e: { taskId: string; userId: string; assigneeId?: string | null; change: string }) {
    if (!e.assigneeId || e.assigneeId === e.userId || e.change === 'done' || !this.notify('task.assigned')) return;
    this.quietly((async () => {
      const [t, who, to] = await Promise.all([this.db.task.findUnique({ where: { id: e.taskId } }), this.db.user.findUnique({ where: { id: e.userId } }),
        this.db.user.findUnique({ where: { id: e.assigneeId! } })]);
      if (!t || !to?.active || !this.wants(to, 'task.assigned')) return;
      const p = await this.db.project.findUnique({ where: { id: t.projectId } });
      await this.send(to.email, 'task', { who: who?.name ?? 'Someone', title: t.title, project: p?.name ?? '', due: t.dueOn ? `, due ${t.dueOn}` : '',
        url: `${this.settings.get('workspace.publicUrl')}/admin#/board?project=${t.projectId}` });
    })());
  }

  @OnEvent(Events.importFailed)
  failed(e: { path: string; error: string }) {
    if (!this.notify('import.failed')) return;
    this.quietly((async () => {
      for (const a of (await this.admins()).filter((x) => this.wants(x, 'import.failed'))) await this.send(a.email, 'failed', { file: e.path.split('/').pop() ?? e.path, error: e.error });
    })());
  }
}

@Global()
@Module({ providers: [EmailService], exports: [EmailService] })
export class EmailModule {}
