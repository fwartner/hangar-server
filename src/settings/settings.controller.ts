import { Body, Controller, Get, HttpCode, Module, Patch, Post } from '@nestjs/common';
import { constants, statfsSync } from 'node:fs';
import { access } from 'node:fs/promises';
import { Can, CurrentUser } from '../auth/auth.guard';
import { fail } from '../common/util';
import { config } from '../config';
import { EmailService } from '../email/email.service';
import type { User } from '../permissions/permissions.service';
import { DbService } from '../prisma/db.service';
import { def, validate } from './registry';
import { SettingsService } from './settings.service';

const STEPS = ['workspace', 'storage', 'email', 'team', 'done'] as const;

@Controller('api')
export class SettingsController {
  constructor(private readonly settings: SettingsService, private readonly email: EmailService, private readonly db: DbService) {}

  @Get('admin/settings') @Can('settings.manage')
  list() { return { groups: this.settings.list() }; }

  @Patch('admin/settings') @Can('settings.manage')
  async update(@CurrentUser() user: User, @Body() b: Record<string, unknown>) {
    await this.settings.update(b, user.id);
    return { groups: this.settings.list() };
  }

  @Get('admin/email-log') @Can('settings.manage')
  async emailLog() {
    return (await this.email.emailLog()).map((m) => ({ id: m.id, to: m.to, subject: m.subject, template: m.template, status: m.status, error: m.error, at: m.createdAt.toISOString() }));
  }

  @Post('admin/settings/email/test') @HttpCode(200) @Can('settings.manage')
  async testEmail(@CurrentUser() user: User) {
    try { await this.email.send(user.email, 'test'); } catch (e: any) {
      if (e?.getStatus) throw e;
      throw fail(502, String(e?.message ?? e));
    }
    return { ok: true, to: user.email, provider: this.settings.get('email.provider') };
  }

  /** What the apps may show signed-in users: branding, ingest addresses, limits. */
  @Get('workspace')
  workspace() {
    const s = this.settings;
    return { name: s.get('workspace.name'), logo: s.get('workspace.logo') || null, accentColor: s.get('workspace.accentColor'),
      publicUrl: s.get('workspace.publicUrl'), ingest: { webdav: s.get('import.webdavAddress') || null, smb: s.get('import.smbAddress') || null },
      uploads: { maxFileBytes: Math.round(s.get('uploads.maxFileGb') * 1e9) || null }, passwordMinLength: s.get('security.passwordMinLength'),
      shares: { expiryDays: s.get('shares.expiryDays') || null, requirePassword: s.get('shares.requirePassword'), allowDownloads: s.get('shares.allowDownloads') },
      mcp: s.get('integrations.mcpEnabled') };
  }

  @Get('setup') @Can('settings.manage')
  async state() {
    return { needsSetup: !this.settings.get('setup.completed'), step: this.settings.get('setup.step'), steps: STEPS, checks: await this.checks() };
  }

  /** `{ step }` remembers where the wizard is; `{ completed: true }` finishes it (needsSetup becomes false). */
  @Post('setup') @HttpCode(200) @Can('settings.manage')
  async advance(@CurrentUser() user: User, @Body() b: { step?: unknown; completed?: unknown }) {
    const done = b.completed === true;
    if (!done && 'error' in validate(def('setup.step'), b.step)) throw fail(400, `step must be one of ${STEPS.join(', ')}`);
    await this.settings.update(done ? { 'setup.completed': true, 'setup.step': 'done' } : { 'setup.step': b.step }, user.id, true);
    return this.state();
  }

  private async checks() {
    const dir = async (path: string) => {
      try {
        await access(path, constants.R_OK | constants.W_OK);
        const s = statfsSync(path);
        return { path, ok: true, free: s.bavail * s.bsize };
      } catch (e: any) { return { path, ok: false, error: e?.code === 'EACCES' ? 'Not writable' : e?.code === 'ENOENT' ? 'Missing' : String(e?.message ?? e) }; }
    };
    const database = await this.db.$queryRaw<{ v: string }[]>`SELECT version() AS v`
      .then(([r]) => ({ ok: true, version: r.v.split(' ').slice(0, 2).join(' ') }), (e) => ({ ok: false, error: String(e?.message ?? e) }));
    return { library: await dir(config.library), cache: await dir(config.cache), ingest: await dir(config.ingest), database };
  }
}

@Module({ controllers: [SettingsController] })
export class SettingsApiModule {}
