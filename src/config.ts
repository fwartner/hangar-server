import { join } from 'node:path';

/** Deployment-only values (paths, database, bootstrap admin). Everything an admin can change lives in src/settings/registry.ts. */
const env = process.env;
const data = env.HANGAR_DATA ?? '/data';

export const config = {
  port: Number(env.PORT ?? 8080),
  /** postgresql://user:pass@host:5432/db */
  databaseUrl: env.DATABASE_URL ?? '',
  library: env.HANGAR_LIBRARY ?? '/library',
  cache: env.HANGAR_CACHE ?? '/cache',
  ingest: env.HANGAR_INGEST ?? '/ingest',
  /** Where archived originals go (a NAS or drive mounted into the container). Empty: archiving is off. */
  archive: env.HANGAR_ARCHIVE ?? '',
  data,
  uploads: join(data, 'uploads'),
  staging: join(data, 'staging'),
  cities: env.HANGAR_CITIES ?? join(data, 'cities15000.txt'),
  adminEmail: env.HANGAR_ADMIN_EMAIL ?? 'admin@hangar.local',
  adminPassword: env.HANGAR_ADMIN_PASSWORD ?? '',
  /** Start once with 1 to reset the admin's password from HANGAR_ADMIN_PASSWORD (or a new random one). */
  adminReset: env.HANGAR_ADMIN_RESET === '1',
};

export type Config = typeof config;
