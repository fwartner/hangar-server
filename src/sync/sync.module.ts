import { Controller, Get, Module, Query, Req, Res } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type { Request, Response } from 'express';
import { CurrentUser } from '../auth/auth.guard';
import { Events } from '../events';
import { assetsJson, clientJson, projectsJson, shootsJson, teamsJson } from '../library/serialize';
import { PermissionsService, type User } from '../permissions/permissions.service';
import { DbService, currentSeq } from '../prisma/db.service';

@Controller('api')
export class SyncController {
  constructor(private readonly db: DbService, private readonly perms: PermissionsService, private readonly events: EventEmitter2) {}

  /** Everything this user may see that changed after `since`. `full: true` means: replace the local copy. */
  @Get('sync')
  async sync(@CurrentUser() u: User, @Query('since') sinceQ: unknown) {
    let since = Math.max(0, Number(sinceQ) || 0);
    const accessSeq = Number((await this.db.meta.findUnique({ where: { k: 'access_seq' } }))?.v ?? 0);
    const full = since > 0 && since < accessSeq;
    if (full) since = 0;
    const seq = await currentSeq(this.db); // read first: rows committed later are only sent twice, never missed
    const p = this.perms, after = { gt: since };
    const [teams, projects, clients, shoots, assets, deleted] = await Promise.all([
      this.db.team.findMany({ where: { AND: [p.teamWhere(u), { seq: after }] }, orderBy: { name: 'asc' } }),
      this.db.project.findMany({ where: { AND: [p.projectWhere(u), { seq: after }] }, orderBy: { name: 'asc' } }),
      this.db.client.findMany({ where: { AND: [p.clientWhere(u), { seq: after }] }, orderBy: { name: 'asc' } }),
      this.db.shoot.findMany({ where: { AND: [p.shootWhere(u), { seq: after }] }, orderBy: { seq: 'asc' } }),
      this.db.asset.findMany({ where: { shoot: p.shootWhere(u), seq: after }, orderBy: { seq: 'asc' } }),
      full ? [] : this.db.tombstone.findMany({ where: { seq: after }, orderBy: { seq: 'asc' } }),
    ]);
    return { seq, full, teams: await teamsJson(this.db, teams), projects: await projectsJson(this.db, projects),
      clients: clients.map(clientJson), shoots: await shootsJson(this.db, shoots), assets: await assetsJson(this.db, assets),
      deleted: deleted.map((d) => ({ entity: d.entity, id: d.entityId })) };
  }

  @Get('events')
  async stream(@Req() req: Request, @Res() res: Response) {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
    res.write(`data: ${JSON.stringify({ seq: await currentSeq(this.db) })}\n\n`);
    let timer: NodeJS.Timeout | null = null;
    const onSeq = (seq: number) => { // coalesce bursts during imports into one event per 500 ms
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        currentSeq(this.db).then((cur) => res.write(`data: ${JSON.stringify({ seq: Math.max(seq, cur) })}\n\n`), () => {});
      }, 500);
    };
    this.events.on(Events.seq, onSeq);
    const ping = setInterval(() => res.write(': ping\n\n'), 25000);
    req.on('close', () => { this.events.off(Events.seq, onSeq); clearInterval(ping); if (timer) clearTimeout(timer); });
  }
}

@Module({ controllers: [SyncController] })
export class SyncModule {}
