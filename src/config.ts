import { join } from 'node:path';

const env = process.env;
const data = env.HANGAR_DATA ?? '/data';

export const config = {
  port: Number(env.PORT ?? 8080),
  /** postgresql://user:pass@host:5432/db */
  databaseUrl: env.DATABASE_URL ?? '',
  /** Public base URL for share links, e.g. https://hangar.tailnet.ts.net */
  publicUrl: (env.HANGAR_PUBLIC_URL ?? '').replace(/\/$/, ''),
  library: env.HANGAR_LIBRARY ?? '/library',
  /** Folder whose disk the "free" number reports. Set to /cache when the library is object storage (S3 mounts report a fake size). */
  freePath: env.HANGAR_FREE_PATH ?? env.HANGAR_LIBRARY ?? '/library',
  cache: env.HANGAR_CACHE ?? '/cache',
  ingest: env.HANGAR_INGEST ?? '/ingest',
  data,
  uploads: join(data, 'uploads'),
  staging: join(data, 'staging'),
  cities: env.HANGAR_CITIES ?? join(data, 'cities15000.txt'),
  shootGapHours: Number(env.HANGAR_SHOOT_GAP_HOURS ?? 3),
  shootGapKm: Number(env.HANGAR_SHOOT_GAP_KM ?? 5),
  /** Seconds a file in /ingest must stay unchanged before import (card copies in progress). */
  ingestSettle: Number(env.HANGAR_INGEST_SETTLE ?? 10),
  /** Days deleted footage stays restorable in the Trash before it is removed for good. */
  trashDays: Number(env.HANGAR_TRASH_DAYS ?? 30),
  proxyHeight: Number(env.HANGAR_PROXY_HEIGHT ?? 1080),
  adminEmail: env.HANGAR_ADMIN_EMAIL ?? 'admin@hangar.local',
  adminPassword: env.HANGAR_ADMIN_PASSWORD ?? '',
  /** Start once with 1 to reset the admin's password from HANGAR_ADMIN_PASSWORD (or a new random one). */
  adminReset: env.HANGAR_ADMIN_RESET === '1',
};

export type Config = typeof config;
