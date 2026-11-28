import { Controller, Get, Module } from '@nestjs/common';
import { readdirSync, statSync, statfsSync } from 'node:fs';
import { join } from 'node:path';
import { config } from '../config';
import { DbService } from '../prisma/db.service';
import { SettingsService } from '../settings/settings.service';

@Controller('api')
export class StatusController {
  constructor(private readonly db: DbService, private readonly settings: SettingsService) {}

  @Get('status')
  async status() {
    const [counts, lib, recent] = await Promise.all([
      this.db.job.groupBy({ by: ['status'], _count: { _all: true } }),
      this.db.asset.aggregate({ _sum: { size: true } }),
      this.db.job.findMany({ orderBy: { id: 'desc' }, take: 20 }),
    ]);
    const n = Object.fromEntries(counts.map((c) => [c.status, c._count._all]));
    let free = 0;
    try { const s = statfsSync(this.settings.get('storage.freePath') || config.library); free = s.bavail * s.bsize; } catch {}
    return {
      queue: { waiting: n.waiting ?? 0, running: n.running ?? 0, done: n.done ?? 0, failed: n.failed ?? 0 },
      storage: { library: Number(lib._sum.size ?? 0), cache: this.cacheSize(), free },
      recent: recent.map((j) => ({ id: j.id, path: j.path, status: j.status, result: j.result, error: j.error, updated: j.updatedAt.toISOString() })),
    };
  }

  // ponytail: walks the cache folder at most once a minute; a counter column only if this ever gets slow.
  private cached = { at: 0, size: 0 };
  private cacheSize() {
    if (Date.now() - this.cached.at < 60_000) return this.cached.size;
    const walk = (d: string): number => readdirSync(d, { withFileTypes: true })
      .reduce((n, e) => n + (e.isDirectory() ? walk(join(d, e.name)) : statSync(join(d, e.name), { throwIfNoEntry: false })?.size ?? 0), 0);
    try { this.cached = { at: Date.now(), size: walk(config.cache) }; } catch {}
    return this.cached.size;
  }
}

@Module({ controllers: [StatusController] })
export class StatusModule {}
