import { Body, Controller, Get, Module, Param, Patch, Req, Res } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Allow } from 'class-validator';
import type { Request, Response } from 'express';
import { join } from 'node:path';
import { CurrentUser } from '../auth/auth.guard';
import { fail, str, tagList } from '../common/util';
import { sendFile } from '../common/send-file';
import { config } from '../config';
import { Events } from '../events';
import { posterPath, proxyPath } from '../import/files';
import { PermissionsService, type User } from '../permissions/permissions.service';
import { DbService, accessChanged, nextSeq } from '../prisma/db.service';
import { getAsset, getShoot, touchShoot } from './serialize';

class ShootPatchDto {
  @Allow() name?: unknown; @Allow() tags?: unknown; @Allow() notes?: unknown; @Allow() projectId?: unknown;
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
    await this.db.tx(async (tx) => {
      // folder stays: files never move after import
      await tx.shoot.update({ where: { id: s.id }, data: { name: name || undefined, tags, projectId: moves ? target : undefined,
        notes: typeof b.notes === 'string' ? b.notes.slice(0, 8000) : undefined } });
      if (moves) await accessChanged(tx);
      await touchShoot(tx, s.id, moves ? s.projectId : null);
    });
    if (moves) this.events.emit(Events.shootMoved, { shootId: s.id, fromProjectId: s.projectId, toProjectId: target, userId: user.id });
    return getShoot(this.db, s.id);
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
