import { Body, Controller, Get, HttpCode, Module, Param, Post } from '@nestjs/common';
import { Allow } from 'class-validator';
import { copyFile, mkdir, rename, stat, unlink } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { CurrentUser } from '../auth/auth.guard';
import { fail } from '../common/util';
import { config } from '../config';
import { sha256, sidecarsOf } from '../import/files';
import { PermissionsService, type User } from '../permissions/permissions.service';
import { DbService, nextSeq } from '../prisma/db.service';

type Direction = 'archive' | 'restore';
export type ArchiveJob = { action: Direction; state: 'running' | 'done' | 'failed'; done: number; total: number; error: string | null };

/** Copies `src` to `dst` through a .part file (never a half file under the real name). */
async function copy(src: string, dst: string) {
  await mkdir(dirname(dst), { recursive: true });
  await copyFile(src, dst + '.part');
  await rename(dst + '.part', dst);
}

/**
 * Moves one clip's original and sidecars between the library and the archive. The original is copied, its copy is
 * hashed and must match the clip's SHA-256, sidecars must match in size; only then the database says where it is,
 * and only then the old files are deleted. A crash in between leaves two copies, never none.
 */
export async function moveOriginal(from: string, to: string, relPath: string, hash: string, commit: () => Promise<void>) {
  const original = join(from, relPath);
  const files = [original, ...await sidecarsOf(original)];
  for (const f of files) {
    const target = join(to, relative(from, f));
    await copy(f, target);
    const ok = f === original ? (await sha256(target)) === hash : (await stat(target)).size === (await stat(f)).size;
    if (!ok) { await unlink(target).catch(() => {}); throw new Error(`The copy of ${relative(from, f)} does not match; nothing was moved.`); }
  }
  await commit();
  for (const f of files) await unlink(f);
}

class ArchiveDto { @Allow() action?: unknown; }

/**
 * A finished project's originals go to the archive folder (HANGAR_ARCHIVE, a NAS or drive) and come back on request.
 * Proxies, posters, search and review stay; downloads of originals are served from the archive.
 */
@Controller('api/projects/:id/archive')
export class ArchiveController {
  /** Per project, the running or last job (kept in memory: a restart ends a job, and starting it again continues). */
  private static jobs = new Map<string, ArchiveJob>();

  constructor(private readonly db: DbService, private readonly perms: PermissionsService) {}

  private async project(user: User, id: string) {
    const p = await this.db.project.findUnique({ where: { id } });
    if (!p) throw fail(404, 'Project not found');
    await this.perms.require(user, 'project.manage', { teamId: p.teamId });
    return p;
  }

  @Get()
  async status(@CurrentUser() user: User, @Param('id') id: string) {
    await this.project(user, id);
    const [archived, inLibrary] = await Promise.all([
      this.db.asset.count({ where: { shoot: { projectId: id }, archived: true } }),
      this.db.asset.count({ where: { shoot: { projectId: id }, archived: false } }),
    ]);
    return { enabled: !!config.archive, archived, inLibrary, job: ArchiveController.jobs.get(id) ?? null };
  }

  /** `{ action: "archive" | "restore" }`: starts moving; GET follows the progress. */
  @Post() @HttpCode(202)
  async start(@CurrentUser() user: User, @Param('id') id: string, @Body() b: ArchiveDto) {
    await this.project(user, id);
    if (!config.archive) throw fail(409, 'No archive folder is set up (HANGAR_ARCHIVE).');
    const action: Direction = b.action === 'restore' ? 'restore' : 'archive';
    if (ArchiveController.jobs.get(id)?.state === 'running') throw fail(409, 'This project is already moving.');
    const assets = await this.db.asset.findMany({ where: { shoot: { projectId: id }, archived: action === 'restore' }, orderBy: { capturedAt: 'asc' } });
    const job: ArchiveJob = { action, state: 'running', done: 0, total: assets.length, error: null };
    ArchiveController.jobs.set(id, job);
    const [from, to] = action === 'archive' ? [config.library, config.archive] : [config.archive, config.library];
    void (async () => {
      try {
        for (const a of assets) {
          await moveOriginal(from, to, a.relPath, a.sha256, () =>
            this.db.tx(async (tx) => { await tx.asset.update({ where: { id: a.id }, data: { archived: action === 'archive', seq: await nextSeq(tx) } }); }));
          job.done++;
        }
        job.state = 'done';
      } catch (e: any) {
        job.state = 'failed';
        job.error = e?.message ?? String(e);
      }
    })();
    return { job };
  }
}

@Module({ controllers: [ArchiveController] })
export class ArchiveModule {}
