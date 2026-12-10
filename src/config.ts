import { join } from 'node:path';

/** Deployment-only values (paths, database, bootstrap admin). Everything an admin can change lives in src/settings/registry.ts. */
// Servers set up while the app was called Hangar keep their HANGAR_* variables; WHARF_* wins when both are set.
for (const [k, v] of Object.entries(process.env)) if (k.startsWith('HANGAR_')) process.env['WHARF_' + k.slice(7)] ??= v;
const env = process.env;
const data = env.WHARF_DATA ?? '/data';

export const config = {
  port: Number(env.PORT ?? 8080),
  /** postgresql://user:pass@host:5432/db */
  databaseUrl: env.DATABASE_URL ?? '',
  library: env.WHARF_LIBRARY ?? '/library',
  cache: env.WHARF_CACHE ?? '/cache',
  ingest: env.WHARF_INGEST ?? '/ingest',
  /** Where archived originals go (a NAS or drive mounted into the container). Empty: archiving is off. */
  archive: env.WHARF_ARCHIVE ?? '',
  data,
  uploads: join(data, 'uploads'),
  staging: join(data, 'staging'),
  cities: env.WHARF_CITIES ?? join(data, 'cities15000.txt'),
  adminEmail: env.WHARF_ADMIN_EMAIL ?? 'admin@wharf.local',
  adminPassword: env.WHARF_ADMIN_PASSWORD ?? '',
  /** Start once with 1 to reset the admin's password from WHARF_ADMIN_PASSWORD (or a new random one). */
  adminReset: env.WHARF_ADMIN_RESET === '1',
};

export type Config = typeof config;
