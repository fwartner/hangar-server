import { Body, Controller, Delete, Get, HttpCode, Module, Param, Patch, Post } from '@nestjs/common';
import { Allow } from 'class-validator';
import { CurrentUser } from '../auth/auth.guard';
import { changes, fail, trimmed } from '../common/util';
import { clientJson } from '../library/serialize';
import { PermissionsService, type User } from '../permissions/permissions.service';
import { DbService, accessChanged, nextSeq, tombstone } from '../prisma/db.service';
import { PortalController, PortalService } from './portal';

class ClientDto {
  @Allow() name?: unknown; @Allow() contact?: unknown; @Allow() email?: unknown; @Allow() phone?: unknown;
  @Allow() notes?: unknown; @Allow() teamId?: unknown; @Allow() portal?: unknown;
}
const fields = (b: ClientDto) => ({ name: trimmed(b.name, 120) || undefined, contact: trimmed(b.contact, 120), email: trimmed(b.email, 200),
  phone: trimmed(b.phone, 60), notes: trimmed(b.notes, 4000), portal: typeof b.portal === 'boolean' ? b.portal : undefined });

@Controller('api/clients')
export class ClientsController {
  constructor(private readonly db: DbService, private readonly perms: PermissionsService, private readonly portal: PortalService) {}

  private async row(id: string) {
    const c = await this.db.client.findUnique({ where: { id } });
    if (!c) throw fail(404, 'Client not found');
    return c;
  }
  /** Team clients: that team's managers; shared clients (no team): admins only. */
  private async manage(user: User, teamId: unknown) {
    if (teamId && !await this.db.team.findUnique({ where: { id: String(teamId) } })) throw fail(404, 'Team not found');
    await this.perms.require(user, 'client.manage', { teamId: teamId ? String(teamId) : null });
  }

  @Get()
  async list(@CurrentUser() user: User) {
    return (await this.db.client.findMany({ where: this.perms.clientWhere(user), orderBy: { name: 'asc' } })).map(clientJson);
  }

  @Post() @HttpCode(200)
  async create(@CurrentUser() user: User, @Body() b: ClientDto) {
    const f = fields(b);
    if (!f.name) throw fail(400, 'Client name required');
    await this.manage(user, b.teamId);
    const c = await this.db.tx(async (tx) => tx.client.create({ data: { name: f.name!, contact: f.contact ?? '', email: f.email ?? '',
      phone: f.phone ?? '', notes: f.notes ?? '', portal: f.portal ?? false, teamId: b.teamId ? String(b.teamId) : null, seq: await nextSeq(tx) } }));
    return clientJson(c);
  }

  @Patch(':id')
  async update(@CurrentUser() user: User, @Param('id') id: string, @Body() b: ClientDto) {
    const c = await this.row(id);
    await this.perms.require(user, 'client.manage', { teamId: c.teamId });
    if (b.teamId !== undefined) await this.manage(user, b.teamId);
    const data = changes({ ...fields(b), teamId: b.teamId === undefined ? undefined : b.teamId ? String(b.teamId) : null });
    const updated = await this.db.tx(async (tx) => {
      const r = await tx.client.update({ where: { id: c.id }, data: { ...data, seq: await nextSeq(tx) } });
      if (b.teamId !== undefined) await accessChanged(tx);
      return r;
    });
    return clientJson(updated);
  }

  /** Emails the client's contact a magic link into the portal. */
  @Post(':id/portal-link') @HttpCode(200)
  async portalLink(@CurrentUser() user: User, @Param('id') id: string) {
    const c = await this.row(id);
    await this.perms.require(user, 'client.manage', { teamId: c.teamId });
    if (!c.portal) throw fail(400, 'Turn on the client portal first');
    if (!c.email) throw fail(400, 'This client has no email address');
    await this.portal.sendLink(c);
    return { sent: true, to: c.email };
  }

  @Delete(':id') @HttpCode(204)
  async remove(@CurrentUser() user: User, @Param('id') id: string) {
    const c = await this.row(id);
    await this.perms.require(user, 'client.manage', { teamId: c.teamId });
    await this.db.tx(async (tx) => {
      await tx.client.delete({ where: { id: c.id } }); // projects keep going without a client
      await tx.project.updateMany({ where: { clientId: null }, data: { seq: await nextSeq(tx) } });
      await tombstone(tx, 'client', c.id);
    });
  }
}

@Module({ controllers: [ClientsController, PortalController], providers: [PortalService] })
export class ClientsModule {}
