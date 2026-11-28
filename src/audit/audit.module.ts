import { type CallHandler, Controller, type ExecutionContext, Get, Global, Injectable, Module, type NestInterceptor, Query } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import type { Request } from 'express';
import { tap } from 'rxjs';
import { Can } from '../auth/auth.guard';
import type { User } from '../permissions/permissions.service';
import { DbService } from '../prisma/db.service';

/** Routes that change nothing worth recording. */
const QUIET = new Set(['POST /api/activity/seen', 'POST /api/passkeys/login/options', 'POST /api/me/passkeys/options', 'POST /api/me/2fa/setup', 'POST /api/mcp', 'POST /api/presence', 'POST /api/presence/live', 'DELETE /api/presence/live']);

/** Writes the audit log. Bodies are never stored (they may hold passwords or keys); the route and the id it touched are. */
@Injectable()
export class AuditService {
  constructor(private readonly db: DbService) {}
  write(e: { actorId?: string | null; actorName: string; action: string; target?: string | null; ip?: string | null }) {
    this.db.auditEntry.create({ data: { actorId: e.actorId ?? null, actorName: e.actorName.slice(0, 120), action: e.action.slice(0, 120),
      target: e.target?.slice(0, 200) ?? null, ip: e.ip?.slice(0, 64) ?? null } }).catch((err) => console.warn('audit:', err?.message ?? err));
  }
}

/** Every successful change by a signed-in person (or the MCP assistant acting as them) is recorded. */
@Injectable()
export class AuditInterceptor implements NestInterceptor {
  constructor(private readonly audit: AuditService) {}
  intercept(ctx: ExecutionContext, next: CallHandler) {
    const req = ctx.switchToHttp().getRequest<Request & { user?: User; route?: { path: string } }>();
    const action = `${req.method} ${req.route?.path ?? req.path}`;
    if (req.method === 'GET' || req.method === 'HEAD' || !req.user || QUIET.has(action)) return next.handle();
    return next.handle().pipe(tap(() => this.audit.write({ actorId: req.user!.id, actorName: req.user!.name || req.user!.email, action,
      target: String(req.params?.id ?? req.params?.token ?? "") || null, ip: req.ip })));
  }
}

@Controller('api/admin/audit')
export class AuditController {
  constructor(private readonly db: DbService) {}

  @Get() @Can('org.admin')
  async list(@Query('userId') userId?: string, @Query('before') before?: string) {
    const at = before && !Number.isNaN(Date.parse(before)) ? new Date(before) : undefined;
    const rows = await this.db.auditEntry.findMany({ where: { ...(userId ? { actorId: userId } : {}), ...(at ? { at: { lt: at } } : {}) }, orderBy: { at: 'desc' }, take: 101 });
    const page = rows.slice(0, 100);
    return { items: page.map((r) => ({ id: r.id, at: r.at.toISOString(), actorId: r.actorId, actor: r.actorName, action: r.action, target: r.target, ip: r.ip })),
      next: rows.length > 100 ? page[page.length - 1].at.toISOString() : null };
  }
}

@Global()
@Module({ controllers: [AuditController], providers: [AuditService, { provide: APP_INTERCEPTOR, useClass: AuditInterceptor }], exports: [AuditService] })
export class AuditModule {}
