import { type CanActivate, createParamDecorator, type ExecutionContext, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { fail } from '../common/util';
import { type Action, PermissionsService, type User } from '../permissions/permissions.service';
import { AuthService } from './auth.service';

const PUBLIC = 'hangar:public', PERMISSION = 'hangar:permission';
/** No sign-in needed (health, login, share pages, admin page). */
export const Public = () => SetMetadata(PUBLIC, true);
/** Resource-free permission checked right after sign-in, before the body is validated. */
export const Can = (action: Action) => SetMetadata(PERMISSION, action);
export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest().user as User);

export function bearer(req: Request) {
  const h = req.headers.authorization ?? '';
  // ?token= only so <video>/AVPlayer and SSE clients without header support can authenticate.
  return h.startsWith('Bearer ') ? h.slice(7) : typeof req.query.token === 'string' ? req.query.token : undefined;
}

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly reflector: Reflector, private readonly auth: AuthService, private readonly perms: PermissionsService) {}

  async canActivate(ctx: ExecutionContext) {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC, targets)) return true;
    const req = ctx.switchToHttp().getRequest<Request & { user?: User }>();
    const user = await this.auth.userFromToken(bearer(req));
    if (!user) throw fail(401, 'Sign in required');
    req.user = user;
    const action = this.reflector.getAllAndOverride<Action | undefined>(PERMISSION, targets);
    if (action) await this.perms.require(user, action);
    return true;
  }
}
