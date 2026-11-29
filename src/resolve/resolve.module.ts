import { Controller, Get, Module, Param, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { stat } from 'node:fs/promises';
import { CurrentUser } from '../auth/auth.guard';
import { fail } from '../common/util';
import { config } from '../config';
import { proxyPath } from '../import/files';
import { type AssetJson, assetsOfShoot, getShoot } from '../library/serialize';
import { PermissionsService, type User } from '../permissions/permissions.service';
import { DbService } from '../prisma/db.service';
import { buildFcpxml, type Preset } from './fcpxml';

const PRESETS = ['stacked', 'chronological', 'selects', 'percamera'];
type Q = Record<string, string | undefined>;

/** DaVinci Resolve: download manifest and FCPXML timelines for a shoot. */
@Controller('api/shoots/:id')
export class ResolveController {
  constructor(private readonly db: DbService, private readonly perms: PermissionsService) {}

  private async selected(user: User, id: string, q: Q) {
    const row = await this.db.shoot.findUnique({ where: { id } });
    if (!row) throw fail(404, 'Shoot not found');
    await this.perms.require(user, 'shoot.export', { shoot: row });
    const shoot = (await getShoot(this.db, id))!;
    const minRating = Math.min(5, Math.max(0, Number(q.minRating) || 0));
    const proxy = q.media === 'proxy';
    const assets = (await assetsOfShoot(this.db, shoot.id)).filter((a) => !a.rejected && a.rating >= minRating && (!proxy || a.hasProxy));
    const relPath = (a: AssetJson) => proxy ? `${shoot.folder}/Proxies/${a.fileName.replace(/\.[^.]+$/, '')}.mp4` : a.relPath;
    return { shoot, assets, proxy, minRating, relPath };
  }

  @Get('manifest')
  async manifest(@CurrentUser() user: User, @Param('id') id: string, @Query() q: Q) {
    const { assets, proxy, relPath } = await this.selected(user, id, q);
    return Promise.all(assets.map(async (a) => ({ assetId: a.id, relPath: relPath(a), fileName: a.fileName,
      size: proxy ? (await stat(proxyPath(config, a.id))).size : a.size, // clients verify downloads against this
      sha256: proxy ? null : a.sha256, url: `/api/assets/${a.id}/${proxy ? 'proxy.mp4' : 'original'}` })));
  }

  /**
   * Review notes at a moment become Resolve markers, so the edit starts where the feedback is: open team comments
   * ("Mara: tighter here") and client notes from deliveries ("Client Anna: …"). Resolved comments stay out.
   */
  private async reviewMarkers(assetIds: string[]) {
    const [comments, clientNotes] = await Promise.all([
      this.db.comment.findMany({ where: { assetId: { in: assetIds }, timecode: { not: null }, resolved: false }, orderBy: { createdAt: 'asc' } }),
      this.db.deliveryNote.findMany({ where: { assetId: { in: assetIds }, timecode: { not: null } }, orderBy: { createdAt: 'asc' } }),
    ]);
    const authorIds = [...new Set(comments.map((c) => c.authorId).filter((id): id is string => !!id))];
    const names = new Map((await this.db.user.findMany({ where: { id: { in: authorIds } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
    const out = new Map<string, { t: number; label: string }[]>();
    const add = (assetId: string, t: number, who: string, body: string) => {
      const label = `${who}: ${body.replace(/\s+/g, ' ').trim()}`;
      out.set(assetId, [...(out.get(assetId) ?? []), { t, label: label.length > 200 ? label.slice(0, 199) + '…' : label }]);
    };
    for (const c of comments) add(c.assetId, c.timecode!, (c.authorId && names.get(c.authorId)) || 'Comment', c.body);
    for (const n of clientNotes) add(n.assetId, n.timecode!, n.authorId ? n.authorName : `Client ${n.authorName}`, n.body);
    return out;
  }

  @Get('fcpxml')
  async fcpxml(@CurrentUser() user: User, @Param('id') id: string, @Query() q: Q, @Res() res: Response) {
    const { shoot, assets, minRating, relPath } = await this.selected(user, id, q);
    const root = q.root;
    if (typeof root !== 'string' || !root.startsWith('/')) throw fail(400, 'root must be the absolute folder the files were downloaded to');
    const preset = (PRESETS.includes(q.preset ?? '') ? q.preset : 'stacked') as Preset;
    const notes = q.comments === '0' ? new Map<string, { t: number; label: string }[]>() : await this.reviewMarkers(assets.map((a) => a.id));
    const xml = buildFcpxml({ name: shoot.name, root, preset, minRating, clips: assets.map((a) => ({ ...a, duration: a.duration, width: a.width ?? 0,
      height: a.height ?? 0, path: relPath(a), roll: a.camera.roll, camera: `${a.camera.make} ${a.camera.model}`,
      markers: [...a.markers, ...(notes.get(a.id) ?? [])] })) });
    res.writeHead(200, { 'content-type': 'application/xml; charset=utf-8',
      'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(`${shoot.name} – ${preset}.fcpxml`)}` });
    res.end(xml);
  }
}

@Module({ controllers: [ResolveController] })
export class ResolveModule {}
