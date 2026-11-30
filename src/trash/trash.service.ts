import { Injectable, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import { existsSync } from 'node:fs';
import { mkdir, rename, rm } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { Asset, Shoot } from '../generated/prisma/client';
import { fail } from '../common/util';
import { config } from '../config';
import { SettingsService } from '../settings/settings.service';
import { moveFile, sidecarsOf, uniquePath } from '../import/files';
import { touchShoot } from '../library/serialize';
import { DbService, nextSeq, tombstone } from '../prisma/db.service';

type Moved = { from: string; to: string }; // paths relative to library/cache root
/** JSON-safe copy of rows (BigInt → number, Date → ISO string) for the trash snapshot. */
const snapshot = <T>(x: T) => JSON.parse(JSON.stringify(x, (_, v) => (typeof v === 'bigint' ? Number(v) : v)));

/**
 * Deleting footage moves it into the Trash: rows are snapshotted, files moved to <library>/.trash/<id> and
 * <cache>/.trash/<id>. Every app drops it at once (tombstones); restoring puts everything back; after
 * storage.trashDays days the trash entry and its files are removed for good.
 */
@Injectable()
export class TrashService implements OnApplicationBootstrap, OnModuleDestroy {
  private sweep?: NodeJS.Timeout;
  constructor(private readonly db: DbService, private readonly settings: SettingsService) {}

  onApplicationBootstrap() {
    this.sweep = setInterval(() => this.sweepTrash().catch((e) => console.error('trash sweep', e)), 3600_000);
  }
  onModuleDestroy() { clearInterval(this.sweep); }

  private async stash(trashId: string, assets: Asset[]) {
    const library: Moved[] = [], cache: Moved[] = [];
    for (const a of assets) {
      const original = join(config.library, a.relPath);
      for (const f of [original, ...await sidecarsOf(original)]) {
        if (!existsSync(f)) continue;
        const to = join('.trash', trashId, relative(config.library, f));
        await moveFile(f, join(config.library, to));
        library.push({ from: to, to: relative(config.library, f) });
      }
      const derived = join(config.cache, a.id);
      if (existsSync(derived)) {
        const to = join('.trash', trashId, a.id);
        await mkdir(dirname(join(config.cache, to)), { recursive: true });
        await rename(derived, join(config.cache, to));
        cache.push({ from: to, to: a.id });
      }
    }
    return { library, cache };
  }

  /** Move the given assets (all from one shoot) to the Trash. Deletes the shoot too when it ends up empty. */
  async trashAssets(userId: string, shoot: Shoot, assets: Asset[], label: string) {
    // The Trash keeps files in the library; an archived original would have to come back first.
    if (assets.some((a) => a.archived)) throw fail(409, 'These originals are in the archive. Bring the project back from the archive first, then delete.');
    const id = randomUUID();
    const files = await this.stash(id, assets);
    return this.db.tx(async (tx) => {
      const remaining = (await tx.asset.count({ where: { shootId: shoot.id } })) - assets.length;
      const shares = remaining ? [] : await tx.share.findMany({ where: { shootId: shoot.id } });
      await tx.trash.create({ data: { id, kind: remaining ? 'clips' : 'shoot', label, data: snapshot({ shoot, assets, shares, files }),
        size: assets.reduce((n, a) => n + a.size, 0n), deletedById: userId, deletedAt: new Date() } });
      for (const a of assets) {
        await tx.asset.delete({ where: { id: a.id } });
        await tombstone(tx, 'asset', a.id);
      }
      if (remaining) await touchShoot(tx, shoot.id);
      else {
        await tx.shoot.delete({ where: { id: shoot.id } }); // shares go with it (restored with the shoot)
        await tombstone(tx, 'shoot', shoot.id);
        if (shoot.projectId) await tx.project.updateMany({ where: { id: shoot.projectId }, data: { seq: await nextSeq(tx) } });
      }
      return { id, kind: remaining ? 'clips' : 'shoot' };
    });
  }

  async restore(trashId: string) {
    const t = await this.db.trash.findUnique({ where: { id: trashId } });
    if (!t) throw fail(404, 'Not in the Trash');
    const { shoot, assets, shares, files } = t.data as any;
    for (const a of assets) {
      if (await this.db.asset.findUnique({ where: { sha256: a.sha256 } })) throw fail(409, `${a.fileName} was imported again meanwhile`);
    }
    const relocated = new Map<string, string>();
    for (const f of files.library as Moved[]) {
      const target = await uniquePath(join(config.library, f.to));
      await moveFile(join(config.library, f.from), target);
      relocated.set(f.to, relative(config.library, target));
    }
    for (const f of files.cache as Moved[]) {
      if (existsSync(join(config.cache, f.from))) await rename(join(config.cache, f.from), join(config.cache, f.to)).catch(() => {});
    }
    await this.db.tx(async (tx) => {
      if (!await tx.shoot.findUnique({ where: { id: shoot.id } })) {
        const projectExists = shoot.projectId && await tx.project.findUnique({ where: { id: shoot.projectId } });
        await tx.shoot.create({ data: { ...shoot, projectId: projectExists ? shoot.projectId : null, seq: await nextSeq(tx) } });
        if (shares.length) await tx.share.createMany({ data: shares });
      }
      for (const a of assets) {
        await tx.asset.create({ data: { ...a, size: BigInt(a.size), relPath: relocated.get(a.relPath) ?? a.relPath, seq: await nextSeq(tx) } });
      }
      await touchShoot(tx, shoot.id);
      await tx.trash.delete({ where: { id: trashId } });
    });
    await rm(join(config.library, '.trash', trashId), { recursive: true, force: true });
    await rm(join(config.cache, '.trash', trashId), { recursive: true, force: true });
    return shoot.id as string;
  }

  async purge(trashId: string) {
    await this.db.trash.deleteMany({ where: { id: trashId } });
    await rm(join(config.library, '.trash', trashId), { recursive: true, force: true });
    await rm(join(config.cache, '.trash', trashId), { recursive: true, force: true });
  }

  /** Remove trash entries older than the storage.trashDays setting. Runs hourly. */
  async sweepTrash() {
    const cutoff = new Date(Date.now() - this.settings.get('storage.trashDays') * 864e5);
    for (const t of await this.db.trash.findMany({ where: { deletedAt: { lt: cutoff } }, select: { id: true } })) await this.purge(t.id);
  }
}
