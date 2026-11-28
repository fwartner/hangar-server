import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { mkdir } from 'node:fs/promises';
import { AppModule } from './app.module';
import { bodies } from './common/errors.filter';
import { config } from './config';

async function main() {
  if (!config.databaseUrl) throw new Error('DATABASE_URL is required, e.g. postgresql://hangar:secret@postgres:5432/hangar');
  for (const d of [config.data, config.library, config.cache, config.ingest, config.uploads, config.staging]) await mkdir(d, { recursive: true });
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bodyParser: false, logger: ['error', 'warn'] });
  app.disable('x-powered-by');
  app.set('etag', false); // sync responses must never come back as 304
  app.set('trust proxy', 'loopback, linklocal, uniquelocal'); // real client IPs (audit log) behind a reverse proxy on the same host or network
  app.use(bodies);
  app.enableShutdownHooks();
  await app.listen(config.port);
  app.getHttpServer().requestTimeout = 0; // large uploads and downloads must not time out
  console.log(`Hangar listening on :${config.port}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
