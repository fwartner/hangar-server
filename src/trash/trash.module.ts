import { Controller, Delete, Get, HttpCode, Module, Param, Post } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type { Trash } from '../generated/prisma/client';
import { Can, CurrentUser } from '../auth/auth.guard';
import { fail } from '../common/util';
import { Events } from '../events';
import { PermissionsService, type User } from '../permissions/permissions.service';
import { DbService, tombstone } from '../prisma/db.service';
import { SettingsService } from '../settings/settings.service';
import { TrashService } from './trash.service';

@Controller('api')
export class TrashController {
  constructor(private readonly db: DbService, private readonly perms: PermissionsService, private readonly trash: TrashService,
    private readonly events: EventEmitter2, private readonly settings: SettingsService) {}

  private entry(t: Trash) {
    const d = t.data as any;
    return { id: t.id, kind: t.kind, label: t.label, shootId: d.shoot.id, shootName: d.shoot.name, clipCount: d.assets.length,
      size: Number(t.size), deletedBy: t.deletedById, deletedAt: t.deletedAt.toISOString(),
      purgeAt: new Date(+t.deletedAt + this.settings.get('storage.trashDays') * 864e5).toISOString() };
  }
  private async shoot(id: string) {
    const s = await this.db.shoot.findUnique({ where: { id } });
    if (!s) throw fail(404, 'Shoot not found');
    return s;
  }

  @Delete('assets/:id') @HttpCode(204)
  async deleteAsset(@CurrentUser() user: User, @Param('id') id: string) {
    const a = await this.db.asset.findUnique({ where: { id } });
    if (!a) throw fail(404, 'Clip not found');
    const s = await this.shoot(a.shootId);
    await this.perms.require(user, 'shoot.delete', { shoot: s });
    const t = await this.trash.trashAssets(user.id, s, [a], a.fileName);
    this.events.emit(Events.itemDeleted, { trashId: t.id, kind: t.kind, shootId: s.id, userId: user.id });
  }

  @Delete('shoots/:id') @HttpCode(204)
  async deleteShoot(@CurrentUser() user: User, @Param('id') id: string) {
    const s = await this.shoot(id);
    await this.perms.require(user, 'shoot.delete', { shoot: s });
    const assets = await this.db.asset.findMany({ where: { shootId: s.id } });
    if (assets.length) {
      const t = await this.trash.trashAssets(user.id, s, assets, s.name);
      this.events.emit(Events.itemDeleted, { trashId: t.id, kind: t.kind, shootId: s.id, userId: user.id });
    } else await this.db.tx(async (tx) => { await tx.shoot.delete({ where: { id: s.id } }); await tombstone(tx, 'shoot', s.id); });
  }

  @Get('trash')
  async list(@CurrentUser() user: User) {
    const all = await this.db.trash.findMany({ orderBy: { deletedAt: 'desc' } });
    const mine = [];
    for (const t of all) if (await this.perms.can(user, 'trash.access', { trash: t })) mine.push(this.entry(t));
    return mine;
  }

  @Post('trash/:id/restore') @HttpCode(200)
  async restore(@CurrentUser() user: User, @Param('id') id: string) {
    const t = await this.db.trash.findUnique({ where: { id } });
    if (!t) throw fail(404, 'Not in the Trash');
    await this.perms.require(user, 'trash.access', { trash: t });
    const shootId = await this.trash.restore(t.id);
    this.events.emit(Events.itemRestored, { trashId: t.id, shootId, userId: user.id });
    return { shootId };
  }

  @Delete('trash/:id') @HttpCode(204) @Can('trash.purge')
  async purge(@Param('id') id: string) {
    if (!await this.db.trash.findUnique({ where: { id } })) throw fail(404, 'Not in the Trash');
    await this.trash.purge(id);
  }
}

@Module({ controllers: [TrashController], providers: [TrashService] })
export class TrashModule {}
