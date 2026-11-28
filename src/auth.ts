import { scryptSync, randomBytes, timingSafeEqual, createHash } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { type Db, newId, now } from './db.ts';
import { HttpError } from './http.ts';

export type User = { id: string; name: string; email: string; role: 'owner' | 'editor' | 'viewer' };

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

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

/** Long-lived per-device token; only its hash is stored. */
export function issueToken(db: Db, userId: string, device: string) {
  const token = randomBytes(32).toString('base64url');
  db.prepare('INSERT INTO tokens(id, hash, user_id, device, last_seen) VALUES(?,?,?,?,?)')
    .run(newId(), sha(token), userId, String(device || 'Unknown device').slice(0, 80), now());
  return token;
}

export function userFromToken(db: Db, token: string | undefined): User | null {
  if (!token) return null;
  const row = db.prepare(`SELECT u.id, u.name, u.email, u.role, t.id AS tid FROM tokens t JOIN users u ON u.id = t.user_id WHERE t.hash = ?`)
    .get(sha(token)) as (User & { tid: string }) | undefined;
  if (!row) return null;
  db.prepare('UPDATE tokens SET last_seen = ? WHERE id = ?').run(now(), row.tid);
  return { id: row.id, name: row.name, email: row.email, role: row.role };
}

export function bearer(req: IncomingMessage, query?: URLSearchParams) {
  const h = req.headers.authorization ?? '';
  // ?token= only so <video>/AVPlayer and SSE clients without header support can authenticate.
  return h.startsWith('Bearer ') ? h.slice(7) : query?.get('token') ?? undefined;
}

export function requireUser(db: Db, req: IncomingMessage, query?: URLSearchParams, write = false): User {
  const user = userFromToken(db, bearer(req, query));
  if (!user) throw new HttpError(401, 'Sign in required');
  if (write && user.role === 'viewer') throw new HttpError(403, 'Viewers cannot change the library');
  return user;
}

export function validEmail(s: unknown): s is string {
  return typeof s === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) && s.length < 200;
}
