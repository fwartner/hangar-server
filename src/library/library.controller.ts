import { Body, Controller, Get, HttpCode, Module, Param, Patch, Post, Req, Res } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Allow } from 'class-validator';
import type { Request, Response } from 'express';
import { existsSync } from 'node:fs';
import { rmdir } from 'node:fs/promises';
import { basename, dirname, extname, join, relative } from 'node:path';
import type { Asset } from '../generated/prisma/client';
import { CurrentUser } from '../auth/auth.guard';
import { fail, str, tagList } from '../common/util';
import { sendFile } from '../common/send-file';
import { config } from '../config';
import { Events } from '../events';
import { moveFile, posterPath, proxyPath, sidecarsOf, uniquePath } from '../import/files';
import { shootFolder } from '../import/organize';
import { PermissionsService, type User } from '../permissions/permissions.service';
import { DbService, type Tx, accessChanged, nextSeq, tombstone } from '../prisma/db.service';
import { getAsset, getShoot, touchShoot } from './serialize';

class ShootPatchDto {
  @Allow() name?: unknown; @Allow() tags?: unknown; @Allow() notes?: unknown; @Allow() projectId?: unknown;
}
class MergeDto { @Allow() from?: unknown; }
class SplitDto { @Allow() assetIds?: unknown; @Allow() name?: unknown; }

const ids = (v: unknown) => Array.isArray(v) && v.length && v.length <= 1000 && v.every((x) => typeof x === 'string') ? [...new Set(v as string[])] : null;

/** Time range and position of a shoot from its clips, after clips moved in or out. */
async function refit(tx: Tx, shootId: string) {
  const r = await tx.asset.aggregate({ where: { shootId }, _min: { capturedAt: true }, _max: { capturedAt: true } });
  const gps = await tx.asset.findFirst({ where: { shootId, lat: { not: null } }, orderBy: { capturedAt: 'asc' }, select: { lat: true, lon: true } });
  await tx.shoot.update({ where: { id: shootId }, data: { startAt: r._min.capturedAt!, endAt: r._max.capturedAt!, lat: gps?.lat ?? null, lon: gps?.lon ?? null } });
}

/** "2026/2026-11-05 Old/DJI Drone/DJI_0830.MP4" under `folder`: camera folder and file name stay. */
const inFolder = (folder: string, relPath: string) => [folder, ...relPath.split('/').slice(2)].join('/');

/**
 * Moves the originals and sidecars of `assets` (library or archive) into `folder`. Nothing is overwritten: a name
 * that is taken gets "_2" (its sidecars follow the new name). Returns the new relPath per clip and an undo.
 * ponytail: missing files are left alone; no lock against an archive job on the same clips.
 */
async function relocate(assets: Asset[], folder: string) {
  const done: { from: string; to: string }[] = [], paths = new Map<string, string>(), dirs = new Set<string>();
  const undo = async () => { for (const m of done.reverse()) await moveFile(m.to, m.from).catch((e) => console.error('undo move', e)); };
  try {
    for (const a of assets) {
      const root = a.archived ? config.archive : config.library, src = join(root, a.relPath);
      if (inFolder(folder, a.relPath) === a.relPath || !existsSync(src)) continue;
      const dst = await uniquePath(join(root, inFolder(folder, a.relPath)));
      const oldStem = basename(src, extname(src)), newStem = basename(dst, extname(dst));
      const sidecars = await sidecarsOf(src);
      await moveFile(src, dst); done.push({ from: src, to: dst });
      for (const f of sidecars) {
        const to = await uniquePath(join(dirname(dst), newStem + basename(f).slice(oldStem.length)));
        await moveFile(f, to); done.push({ from: f, to });
      }
      paths.set(a.id, relative(root, dst));
      dirs.add(dirname(src)).add(dirname(dirname(src)));
    }
  } catch (e) { await undo(); throw e; }
  // empty camera folders first, then the shoot folder; anything still holding files stays
  const cleanup = async () => { for (const d of [...dirs].sort((x, y) => y.length - x.length)) await rmdir(d).catch(() => {}); };
  return { paths, undo, cleanup };
}

class AssetPatchDto {
  @Allow() rating?: unknown; @Allow() rejected?: unknown; @Allow() notes?: unknown; @Allow() tags?: unknown; @Allow() markers?: unknown; @Allow() inPoint?: unknown; @Allow() outPoint?: unknown;
}

@Controller('api')
export class LibraryController {
  constructor(private readonly db: DbService, private readonly perms: PermissionsService, private readonly events: EventEmitter2) {}

  private async shoot(id: string) {
    const s = await this.db.shoot.findUnique({ where: { id } });
    if (!s) throw fail(404, 'Shoot not found');
    return s;
  }

  @Patch('shoots/:id')
  async patchShoot(@CurrentUser() user: User, @Param('id') id: string, @Body() b: ShootPatchDto) {
    const s = await this.shoot(id);
    await this.perms.require(user, 'shoot.edit', { shoot: s });
    const name = str(b.name, 80)?.trim(), tags = tagList(b.tags);
    const target = b.projectId === undefined ? undefined : (b.projectId ? String(b.projectId) : null);
    const moves = target !== undefined && target !== s.projectId;
    if (moves && target) {
      const p = await this.db.project.findUnique({ where: { id: target } });
      if (!p) throw fail(404, 'Project not found');
      await this.perms.require(user, 'team.edit', { teamId: p.teamId });
    }
    // a new name moves the shoot's files into a matching folder (clips merged in from other folders too)
    const folder = name && name !== s.name ? shootFolder(s.startAt.toISOString(), name) : undefined;
    const files = folder ? await relocate(await this.db.asset.findMany({ where: { shootId: s.id } }), folder) : undefined;
    try {
      await this.db.tx(async (tx) => {
        await tx.shoot.update({ where: { id: s.id }, data: { name: name || undefined, tags, projectId: moves ? target : undefined, folder,
          notes: typeof b.notes === 'string' ? b.notes.slice(0, 8000) : undefined } });
        for (const [id, relPath] of files?.paths ?? []) await tx.asset.update({ where: { id }, data: { relPath } });
        if (moves) await accessChanged(tx);
        await touchShoot(tx, s.id, moves ? s.projectId : null);
      });
    } catch (e) { await files?.undo(); throw e; }
    await files?.cleanup();
    if (moves) this.events.emit(Events.shootMoved, { shootId: s.id, fromProjectId: s.projectId, toProjectId: target, userId: user.id });
    return getShoot(this.db, s.id);
  }

  /** Fold other shoots into this one. Files stay where they are until the shoot is renamed. */
  @Post('shoots/:id/merge') @HttpCode(200)
  async merge(@CurrentUser() user: User, @Param('id') id: string, @Body() b: MergeDto) {
    const s = await this.shoot(id);
    await this.perms.require(user, 'shoot.edit', { shoot: s });
    const from = ids(b.from)?.filter((x) => x !== s.id);
    if (!from?.length) throw fail(400, 'Pick the shoots to merge in');
    const sources = [];
    for (const f of from) {
      const src = await this.shoot(f);
      await this.perms.require(user, 'shoot.delete', { shoot: src });
      // ponytail: same project only, so merging never widens who sees footage; move first, then merge
      if (src.projectId !== s.projectId) throw fail(409, 'Shoots have to be in the same project to merge');
      sources.push(src);
    }
    await this.db.tx(async (tx) => {
      await tx.asset.updateMany({ where: { shootId: { in: from } }, data: { shootId: s.id } });
      await tx.task.updateMany({ where: { shootId: { in: from } }, data: { shootId: s.id } });
      await tx.activity.updateMany({ where: { shootId: { in: from } }, data: { shootId: s.id } });
      // share links of merged shoots go: they would otherwise show footage nobody shared
      await tx.shoot.deleteMany({ where: { id: { in: from } } });
      for (const f of from) await tombstone(tx, 'shoot', f);
      await refit(tx, s.id);
      await touchShoot(tx, s.id);
    });
    return getShoot(this.db, s.id);
  }

  /** Move some clips of a shoot into a new shoot (same project, same folder on disk). */
  @Post('shoots/:id/split') @HttpCode(201)
  async split(@CurrentUser() user: User, @Param('id') id: string, @Body() b: SplitDto) {
    const s = await this.shoot(id);
    await this.perms.require(user, 'shoot.edit', { shoot: s });
    const move = ids(b.assetIds);
    if (!move) throw fail(400, 'Pick the clips for the new shoot');
    const [found, total] = await Promise.all([this.db.asset.count({ where: { id: { in: move }, shootId: s.id } }), this.db.asset.count({ where: { shootId: s.id } })]);
    if (found !== move.length) throw fail(400, 'Every clip has to be from this shoot');
    if (found === total) throw fail(400, 'Leave at least one clip in the shoot');
    const name = str(b.name, 80)?.trim() || `${s.name} 2`;
    const created = await this.db.tx(async (tx) => {
      const n = await tx.shoot.create({ data: { name, place: s.place, startAt: s.startAt, endAt: s.endAt, folder: s.folder, tags: s.tags as string[],
        projectId: s.projectId, createdById: user.id, seq: await nextSeq(tx) } });
      await tx.asset.updateMany({ where: { id: { in: move } }, data: { shootId: n.id } });
      await refit(tx, n.id); await refit(tx, s.id);
      await touchShoot(tx, n.id); await touchShoot(tx, s.id);
      return n;
    });
    return getShoot(this.db, created.id);
  }

  @Patch('assets/:id')
  async patchAsset(@CurrentUser() user: User, @Param('id') id: string, @Body() b: AssetPatchDto) {
    const a = await this.db.asset.findUnique({ where: { id } });
    if (!a) throw fail(404, 'Clip not found');
    await this.perms.require(user, 'shoot.edit', { shoot: await this.shoot(a.shootId) });
    const data: Record<string, unknown> = {};
    if (Number.isInteger(b.rating) && (b.rating as number) >= 0 && (b.rating as number) <= 5) data.rating = b.rating;
    if (typeof b.rejected === 'boolean') data.rejected = b.rejected;
    if (typeof b.notes === 'string') data.notes = b.notes.slice(0, 2000);
    const tags = tagList(b.tags);
    if (tags) data.tags = tags;
    if (Array.isArray(b.markers)) {
      data.markers = b.markers.filter((m: any) => Number.isFinite(m?.t) && m.t >= 0).slice(0, 200)
        .map((m: any) => ({ t: Math.round(m.t * 1000) / 1000, label: String(m.label ?? '').slice(0, 200) }));
    }
    for (const k of ['inPoint', 'outPoint'] as const) {
      const v = b[k];
      if (v === null) data[k] = null;
      else if (v !== undefined) { if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) throw fail(400, 'In and out are seconds into the clip'); data[k] = Math.round(v * 1000) / 1000; }
    }
    const inP = 'inPoint' in data ? data.inPoint : a.inPoint, outP = 'outPoint' in data ? data.outPoint : a.outPoint;
    if (inP != null && outP != null && (outP as number) <= (inP as number)) throw fail(400, 'Out has to come after in');
    if (!Object.keys(data).length) throw fail(400, 'Nothing to change');
    await this.db.tx(async (tx) => tx.asset.update({ where: { id }, data: { ...data, seq: await nextSeq(tx) } }));
    return getAsset(this.db, id);
  }

  private async file(user: User, id: string) {
    const a = await this.db.asset.findUnique({ where: { id } });
    if (!a) throw fail(404, 'Clip not found');
    await this.perms.require(user, 'shoot.view', { shoot: await this.shoot(a.shootId) });
    return a;
  }

  @Get('assets/:id/poster.jpg')
  async poster(@CurrentUser() user: User, @Param('id') id: string, @Req() req: Request, @Res() res: Response) {
    await sendFile(req, res, posterPath(config, (await this.file(user, id)).id), { cache: true });
  }

  @Get('assets/:id/proxy.mp4')
  async proxy(@CurrentUser() user: User, @Param('id') id: string, @Req() req: Request, @Res() res: Response) {
    await sendFile(req, res, proxyPath(config, (await this.file(user, id)).id), { cache: true });
  }

  @Get('assets/:id/original')
  async original(@CurrentUser() user: User, @Param('id') id: string, @Req() req: Request, @Res() res: Response) {
    const a = await this.file(user, id);
    await sendFile(req, res, join(a.archived ? config.archive : config.library, a.relPath), { download: a.fileName });
  }
}

@Module({ controllers: [LibraryController] })
export class LibraryModule {}
