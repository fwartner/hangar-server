import { randomUUID } from 'node:crypto';
import net from 'node:net';
import tls from 'node:tls';

/** Minimal senders: Postmark over HTTPS (primary) and plain SMTP with STARTTLS/TLS and AUTH PLAIN. Text, or text + HTML as multipart/alternative. */
export type Mail = { to: string; subject: string; text: string; html?: string };
export type From = { address: string; name: string };
export type Smtp = { host: string; port: number; user: string; password: string };

const header = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s).toString('base64')}?=`);
const fromHeader = (f: From) => (f.name ? `${header(f.name.replace(/["\r\n]/g, ''))} <${f.address}>` : f.address);
const clean = (s: string) => s.replace(/[\r\n]/g, ' ');

export async function sendPostmark(token: string, from: From, m: Mail, fetchImpl: typeof fetch = fetch) {
  const r = await fetchImpl('https://api.postmarkapp.com/email', {
    method: 'POST',
    headers: { accept: 'application/json', 'content-type': 'application/json', 'x-postmark-server-token': token },
    body: JSON.stringify({ From: fromHeader(from), To: m.to, Subject: m.subject, TextBody: m.text, ...(m.html ? { HtmlBody: m.html } : {}), MessageStream: 'outbound' }),
    signal: AbortSignal.timeout(20_000),
  });
  const out = await r.json().catch(() => ({})) as { ErrorCode?: number; Message?: string };
  if (!r.ok || out.ErrorCode) throw new Error(`Postmark: ${out.Message ?? `HTTP ${r.status}`}`);
}

/** RFC 5322 message, body base64 so line length and leading dots never matter. */
export function buildMessage(from: From, m: Mail, date = new Date()) {
  const b64 = (t: string) => Buffer.from(t.replace(/\r?\n/g, '\r\n')).toString('base64').replace(/.{76}/g, '$&\r\n');
  const head = [`From: ${fromHeader(from)}`, `To: ${clean(m.to)}`, `Subject: ${header(clean(m.subject))}`, `Date: ${date.toUTCString()}`,
    `Message-ID: <${randomUUID()}@${from.address.split('@')[1] ?? 'hangar'}>`, 'MIME-Version: 1.0'];
  if (!m.html) return [...head, 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64', '', b64(m.text)].join('\r\n');
  const boundary = `hangar-${randomUUID()}`;
  const part = (type: string, body: string) => [`--${boundary}`, `Content-Type: ${type}; charset=utf-8`, 'Content-Transfer-Encoding: base64', '', b64(body)];
  return [...head, `Content-Type: multipart/alternative; boundary="${boundary}"`, '',
    ...part('text/plain', m.text), ...part('text/html', m.html), `--${boundary}--`, ''].join('\r\n');
}

class Conversation {
  private buf = ''; private lines: string[] = []; private wake: (() => void) | null = null; private err: Error | null = null;
  constructor(public sock: net.Socket) { this.attach(sock); }

  attach(sock: net.Socket) {
    this.sock = sock;
    sock.setTimeout(20_000, () => sock.destroy(new Error('SMTP server timed out')));
    sock.on('data', (d: Buffer) => {
      this.buf += d.toString('utf8');
      for (let i; (i = this.buf.indexOf('\n')) >= 0; this.buf = this.buf.slice(i + 1)) this.lines.push(this.buf.slice(0, i).replace(/\r$/, ''));
      this.wake?.();
    });
    sock.on('error', (e) => { this.err = e; this.wake?.(); });
    sock.on('close', () => { this.err ??= new Error('SMTP connection closed'); this.wake?.(); });
  }

  /** Reads one (multi-line) reply and checks its code. */
  async reply(...ok: number[]) {
    const parts: string[] = [];
    for (;;) {
      while (!this.lines.length) { if (this.err) throw this.err; await new Promise<void>((r) => { this.wake = r; }); }
      const l = this.lines.shift()!;
      parts.push(l.slice(4));
      if (l[3] === '-') continue;
      const code = Number(l.slice(0, 3));
      if (!ok.includes(code)) throw new Error(`SMTP: ${l}`);
      return parts.join('\n');
    }
  }

  async cmd(line: string, ...ok: number[]) { this.sock.write(`${line}\r\n`); return this.reply(...ok); }
}

export async function sendSmtp(s: Smtp, from: From, m: Mail) {
  const implicitTls = s.port === 465;
  const sock = implicitTls ? tls.connect({ host: s.host, port: s.port, servername: s.host }) : net.connect({ host: s.host, port: s.port });
  const c = new Conversation(sock);
  let secure = implicitTls;
  try {
    await c.reply(220);
    let caps = await c.cmd('EHLO hangar', 250);
    if (!secure && /^STARTTLS$/im.test(caps)) {
      await c.cmd('STARTTLS', 220);
      sock.removeAllListeners('data'); sock.removeAllListeners('error'); sock.removeAllListeners('close'); sock.setTimeout(0);
      const upgraded = tls.connect({ socket: sock, servername: s.host });
      await new Promise<void>((ok, bad) => { upgraded.once('secureConnect', ok); upgraded.once('error', bad); });
      c.attach(upgraded);
      secure = true;
      caps = await c.cmd('EHLO hangar', 250);
    }
    if (s.user) {
      if (!secure) throw new Error('SMTP server offers no TLS; not sending the password in clear text');
      await c.cmd(`AUTH PLAIN ${Buffer.from(`\0${s.user}\0${s.password}`).toString('base64')}`, 235);
    }
    await c.cmd(`MAIL FROM:<${clean(from.address)}>`, 250);
    await c.cmd(`RCPT TO:<${clean(m.to)}>`, 250, 251);
    await c.cmd('DATA', 354);
    await c.cmd(`${buildMessage(from, m)}\r\n.`, 250);
    await c.cmd('QUIT', 221).catch(() => {});
  } finally {
    c.sock.destroy();
  }
}
