import { Body, Controller, Delete, Get, HttpCode, Param, Post } from '@nestjs/common';
import {
  type AuthenticatorTransport, generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse,
} from '@simplewebauthn/server';
import { randomUUID } from 'node:crypto';
import { fail, trimmed } from '../common/util';
import type { User } from '../permissions/permissions.service';
import { DbService } from '../prisma/db.service';
import { SettingsService } from '../settings/settings.service';
import { CurrentUser, Public } from './auth.guard';
import { AuthService, userJson } from './auth.service';

/** Challenges waiting for an answer, 5 minutes each. ponytail: in memory, fine for one server process; a shared store if Hangar ever runs several. */
const pending = new Map<string, { challenge: string; userId?: string; until: number }>();
const remember = (key: string, challenge: string, userId?: string) => {
  const now = Date.now();
  for (const [k, v] of pending) if (v.until < now) pending.delete(k);
  pending.set(key, { challenge, userId, until: now + 5 * 60_000 });
};
const take = (key: string) => { const p = pending.get(key); pending.delete(key); return p && p.until > Date.now() ? p : undefined; };

/** Passkeys: sign in without a password. The relying party is the workspace's public address. */
@Controller('api')
export class PasskeysController {
  constructor(private readonly db: DbService, private readonly settings: SettingsService, private readonly auth: AuthService) {}

  private rp() {
    const url = this.settings.get('workspace.publicUrl');
    if (!url) throw fail(400, 'Set the public address under Settings first; passkeys belong to it');
    const u = new URL(url);
    return { rpID: u.hostname, origin: u.origin, rpName: this.settings.get('workspace.name') || 'Hangar' };
  }

  @Get('me/passkeys')
  async list(@CurrentUser() user: User) {
    const rows = await this.db.passkey.findMany({ where: { userId: user.id }, orderBy: { createdAt: 'asc' } });
    return rows.map((p) => ({ id: p.id, name: p.name, createdAt: p.createdAt.toISOString(), lastUsedAt: p.lastUsedAt?.toISOString() ?? null }));
  }

  @Post('me/passkeys/options') @HttpCode(200)
  async registerOptions(@CurrentUser() user: User) {
    const { rpID, rpName } = this.rp();
    const existing = await this.db.passkey.findMany({ where: { userId: user.id } });
    const options = await generateRegistrationOptions({ rpName, rpID, userName: user.email, userDisplayName: user.name, attestationType: 'none',
      excludeCredentials: existing.map((p) => ({ id: p.id, transports: p.transports as AuthenticatorTransport[] })),
      authenticatorSelection: { residentKey: 'required', userVerification: 'preferred' } });
    remember('reg:' + user.id, options.challenge, user.id);
    return options;
  }

  @Post('me/passkeys') @HttpCode(200)
  async register(@CurrentUser() user: User, @Body() b: { response?: any; name?: unknown }) {
    const { rpID, origin } = this.rp(), p = take('reg:' + user.id);
    if (!p || !b?.response) throw fail(400, 'Start adding the passkey again');
    const v = await verifyRegistrationResponse({ response: b.response, expectedChallenge: p.challenge, expectedOrigin: origin, expectedRPID: rpID })
      .catch((e) => { throw fail(400, `The passkey wasn't accepted: ${e.message}`); });
    if (!v.verified || !v.registrationInfo) throw fail(400, "The passkey wasn't accepted");
    const c = v.registrationInfo.credential;
    await this.db.passkey.create({ data: { id: c.id, userId: user.id, publicKey: Buffer.from(c.publicKey), counter: c.counter,
      transports: c.transports ?? [], name: trimmed(b.name, 80) || 'Passkey' } });
    return this.list(user);
  }

  @Delete('me/passkeys/:id') @HttpCode(204)
  async remove(@CurrentUser() user: User, @Param('id') id: string) {
    await this.db.passkey.deleteMany({ where: { id, userId: user.id } });
  }

  /** Sign-in, step 1: a challenge for any passkey of this workspace (the browser offers the person's own). */
  @Public() @Post('passkeys/login/options') @HttpCode(200)
  async loginOptions() {
    const { rpID } = this.rp();
    const options = await generateAuthenticationOptions({ rpID, userVerification: 'preferred' });
    const ticket = randomUUID();
    remember('auth:' + ticket, options.challenge);
    return { ticket, options };
  }

  /** Sign-in, step 2: the signed challenge; answers like /api/login. A passkey is a second factor on its own, so no code is asked. */
  @Public() @Post('passkeys/login') @HttpCode(200)
  async login(@Body() b: { ticket?: unknown; response?: any; device?: unknown }) {
    const { rpID, origin } = this.rp(), p = take('auth:' + String(b?.ticket ?? ''));
    const key = p && b?.response?.id ? await this.db.passkey.findUnique({ where: { id: String(b.response.id) }, include: { user: true } }) : null;
    if (!p || !key || !key.user.active || (key.user.accessUntil && key.user.accessUntil < new Date())) throw fail(401, "That passkey isn't known here. Sign in with your password");
    const v = await verifyAuthenticationResponse({ response: b.response, expectedChallenge: p.challenge, expectedOrigin: origin, expectedRPID: rpID,
      credential: { id: key.id, publicKey: new Uint8Array(key.publicKey), counter: key.counter, transports: key.transports as AuthenticatorTransport[] } })
      .catch(() => ({ verified: false, authenticationInfo: undefined }));
    if (!v.verified || !v.authenticationInfo) throw fail(401, "That passkey didn't check out. Try again or use your password");
    await this.db.passkey.update({ where: { id: key.id }, data: { counter: v.authenticationInfo.newCounter, lastUsedAt: new Date() } });
    return { token: await this.auth.issueToken(key.userId, String(b.device ?? 'Passkey').slice(0, 80)), user: userJson(key.user) };
  }
}
