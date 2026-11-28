import { scryptSync, randomBytes, timingSafeEqual, createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { IncomingMessage } from 'node:http';
import { type Db, newId, now } from './db.ts';
import { HttpError } from './http.ts';
import type { User } from './access.ts';
import type { Config } from './config.ts';

export function hashPassword(pw: string) {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString('base64')}$${scryptSync(pw, salt, 32).toString('base64')}`;
}

export function checkPassword(pw: string, stored: string) {
  const [, salt, hash] = stored.split('$');
  if (!salt || !hash) return false;
  const a = scryptSync(pw, Buffer.from(salt, 'base64'), 32), b = Buffer.from(hash, 'base64');
  return a.length === b.length && timingSafeEqual(a, b);
}

export function validPassword(pw: unknown): asserts pw is string {
  if (typeof pw !== 'string' || pw.length < 10) throw new HttpError(400, 'Passwords need at least 10 characters');
}

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

/** Long-lived per-device token; only its hash is stored. */
export function issueToken(db: Db, userId: string, device: string) {
  const token = randomBytes(32).toString('base64url');
  db.prepare('INSERT INTO tokens(id, hash, user_id, device, last_seen) VALUES(?,?,?,?,?)')
    .run(newId(), sha(token), userId, String(device || 'Unknown device').slice(0, 80), now());
  return token;
}

export const userJson = (u: any): User => ({ id: u.id, name: u.name, email: u.email, role: u.role, mustChangePassword: !!u.must_change });

export function userFromToken(db: Db, token: string | undefined): (User & { tokenId: string }) | null {
  if (!token) return null;
  const row = db.prepare(`SELECT u.*, t.id AS tid FROM tokens t JOIN users u ON u.id = t.user_id WHERE t.hash = ? AND u.active = 1`)
    .get(sha(token)) as any;
  if (!row) return null;
  db.prepare('UPDATE tokens SET last_seen = ? WHERE id = ?').run(now(), row.tid);
  return { ...userJson(row), tokenId: row.tid };
}

export function bearer(req: IncomingMessage, query?: URLSearchParams) {
  const h = req.headers.authorization ?? '';
  // ?token= only so <video>/AVPlayer and SSE clients without header support can authenticate.
  return h.startsWith('Bearer ') ? h.slice(7) : query?.get('token') ?? undefined;
}

export function requireUser(db: Db, req: IncomingMessage, query?: URLSearchParams) {
  const user = userFromToken(db, bearer(req, query));
  if (!user) throw new HttpError(401, 'Sign in required');
  return user;
}

export function validEmail(s: unknown): s is string {
  return typeof s === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) && s.length < 200;
}

/**
 * The first start creates an admin from HANGAR_ADMIN_EMAIL / HANGAR_ADMIN_PASSWORD. Without a password a random
 * one is generated, printed once to the log and saved to <data>/initial-admin.txt, and must be changed at first
 * sign-in. Start once with HANGAR_ADMIN_RESET=1 to reset that admin's password from the env (lost password).
 */
export function ensureAdmin(db: Db, cfg: Config) {
  const hasUsers = !!db.prepare('SELECT 1 FROM users').get();
  if (hasUsers && !cfg.adminReset) return;
  if (cfg.adminPassword && cfg.adminPassword.length < 10) throw new Error('HANGAR_ADMIN_PASSWORD needs at least 10 characters');
  const generated = !cfg.adminPassword;
  const password = cfg.adminPassword || randomBytes(12).toString('base64url');
  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(cfg.adminEmail) as { id: string } | undefined;
  if (existing) {
    db.prepare(`UPDATE users SET pass = ?, must_change = ?, active = 1, role = 'admin' WHERE id = ?`).run(hashPassword(password), generated ? 1 : 0, existing.id);
    db.prepare('DELETE FROM tokens WHERE user_id = ?').run(existing.id);
  } else {
    db.prepare(`INSERT INTO users(id, name, email, pass, role, must_change, created) VALUES(?, 'Admin', ?, ?, 'admin', ?, ?)`)
      .run(newId(), cfg.adminEmail, hashPassword(password), generated ? 1 : 0, now());
  }
  if (!generated) return console.log(`Hangar admin ${cfg.adminEmail}: ${existing ? 'password reset' : 'created'} from HANGAR_ADMIN_PASSWORD.`);
  const note = `Hangar admin account\n  email:    ${cfg.adminEmail}\n  password: ${password}\nChange it after signing in (web: /admin, or in the apps).\n`;
  console.log(`\n${note}`);
  try { writeFileSync(join(cfg.data, 'initial-admin.txt'), note, { mode: 0o600 }); } catch {}
}
