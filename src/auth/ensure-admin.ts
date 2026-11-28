import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PrismaClient } from '../generated/prisma/client';
import type { Config } from '../config';
import { hashPassword } from './passwords';

/**
 * The first start creates an admin from HANGAR_ADMIN_EMAIL / HANGAR_ADMIN_PASSWORD. Without a password a random
 * one is generated, printed once to the log and saved to <data>/initial-admin.txt, and must be changed at first
 * sign-in. Start once with HANGAR_ADMIN_RESET=1 to reset that admin's password from the env (lost password).
 */
export async function ensureAdmin(db: PrismaClient, cfg: Pick<Config, 'adminEmail' | 'adminPassword' | 'adminReset' | 'data'>) {
  const hasUsers = (await db.user.count()) > 0;
  if (hasUsers && !cfg.adminReset) return;
  if (cfg.adminPassword && cfg.adminPassword.length < 10) throw new Error('HANGAR_ADMIN_PASSWORD needs at least 10 characters');
  const generated = !cfg.adminPassword;
  const password = cfg.adminPassword || randomBytes(12).toString('base64url');
  const existing = await db.user.findUnique({ where: { email: cfg.adminEmail } });
  if (existing) {
    await db.$transaction([
      db.user.update({ where: { id: existing.id }, data: { pass: hashPassword(password), mustChange: generated, active: true, role: 'admin' } }),
      db.token.deleteMany({ where: { userId: existing.id } }),
    ]);
  } else {
    await db.user.create({ data: { name: 'Admin', email: cfg.adminEmail, pass: hashPassword(password), role: 'admin', mustChange: generated } });
  }
  if (!generated) return console.log(`Hangar admin ${cfg.adminEmail}: ${existing ? 'password reset' : 'created'} from HANGAR_ADMIN_PASSWORD.`);
  const note = `Hangar admin account\n  email:    ${cfg.adminEmail}\n  password: ${password}\nChange it after signing in (web: /admin, or in the apps).\n`;
  console.log(`\n${note}`);
  try { writeFileSync(join(cfg.data, 'initial-admin.txt'), note, { mode: 0o600 }); } catch {}
}
