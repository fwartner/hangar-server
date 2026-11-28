// Test helper: a fresh, migrated Postgres database per test file on the server in DATABASE_URL (see scripts/test-db.sh).
import pg from 'pg';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';

export async function freshDatabase(prefix: string) {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL must point at a Postgres server (npm test starts one)');
  const base = new URL(process.env.DATABASE_URL), name = `${prefix}_${randomUUID().slice(0, 8)}`;
  const admin = async (sql: string) => {
    const c = new pg.Client({ connectionString: base.href });
    await c.connect();
    try { await c.query(sql); } finally { await c.end(); }
  };
  await admin(`CREATE DATABASE "${name}"`);
  const url = new URL(base.href);
  url.pathname = `/${name}`;
  execFileSync('node_modules/.bin/prisma', ['migrate', 'deploy'], { env: { ...process.env, DATABASE_URL: url.href }, stdio: 'pipe' });
  return { url: url.href, drop: () => admin(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`) };
}
