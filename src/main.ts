import { createServer } from 'node:http';
import { mkdir } from 'node:fs/promises';
import { config } from './config.ts';
import { openDb } from './db.ts';
import { ensureAdmin } from './auth.ts';
import { routes } from './routes.ts';
import { worker, scanIngest } from './importer.ts';
import { sweepTrash } from './trash.ts';

for (const d of [config.data, config.library, config.cache, config.ingest, config.uploads, config.staging]) await mkdir(d, { recursive: true });

const db = openDb(config.db);
ensureAdmin(db, config);
const app = routes(db, config);
const server = createServer((req, res) => void app.handle(req, res));
server.requestTimeout = 0; // large uploads and downloads must not time out
server.listen(config.port, () => console.log(`Hangar listening on :${config.port}`));

const stop = new AbortController();
worker(db, config, stop.signal);
const scan = setInterval(() => scanIngest(db, config).catch((e) => console.error('ingest scan', e)), 5000);
const sweep = setInterval(() => sweepTrash(db, config).catch((e) => console.error('trash sweep', e)), 3600_000);

for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => {
  stop.abort(); clearInterval(scan); clearInterval(sweep);
  server.close(() => { db.close(); process.exit(0); });
  setTimeout(() => process.exit(0), 3000).unref();
});
