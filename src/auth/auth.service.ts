import { Injectable, type OnApplicationBootstrap } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { DbService } from '../prisma/db.service';
import type { Role, User } from '../permissions/permissions.service';
import { config } from '../config';
import { SettingsService } from '../settings/settings.service';
import { sha } from './passwords';
import { ensureAdmin } from './ensure-admin';

type UserRow = { id: string; name: string; email: string; role: string; mustChange: boolean };
export const userJson = (u: UserRow) => ({ id: u.id, name: u.name, email: u.email, role: u.role as Role, mustChangePassword: u.mustChange });

@Injectable()
export class AuthService implements OnApplicationBootstrap {
  constructor(private readonly db: DbService, private readonly settings: SettingsService) {}

  onApplicationBootstrap() { return ensureAdmin(this.db, config); }

  /** Long-lived per-device token; only its hash is stored. */
  async issueToken(userId: string, device: unknown, kind: 'device' | 'mcp' = 'device') {
    const token = randomBytes(32).toString('base64url'), now = new Date(); // same instant: "never used" is lastSeen === createdAt
    await this.db.token.create({ data: { hash: sha(token), userId, device: String(device || 'Unknown device').slice(0, 80), kind, lastSeen: now, createdAt: now } });
    return token;
  }

  async userFromToken(token: string | undefined): Promise<User | null> {
    if (!token) return null;
    const t = await this.db.token.findUnique({ where: { hash: sha(token) }, include: { user: true } });
    if (!t || !t.user.active || (t.user.accessUntil && t.user.accessUntil < new Date())) return null;
    const days = this.settings.get('security.sessionDays');
    if (days && t.kind !== 'mcp' && Date.now() - +t.lastSeen > days * 864e5) { await this.db.token.delete({ where: { id: t.id } }).catch(() => {}); return null; }
    await this.db.token.update({ where: { id: t.id }, data: { lastSeen: new Date() } });
    return { ...userJson(t.user), tokenId: t.id };
  }
}
