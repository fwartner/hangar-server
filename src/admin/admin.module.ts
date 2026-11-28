import { Controller, Get, Module, Res } from '@nestjs/common';
import type { Response } from 'express';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Public } from '../auth/auth.guard';
import { SettingsService } from '../settings/settings.service';

export const VERSION = '0.4.0';

@Public() @Controller()
export class AdminController {
  private readonly page = readFileSync(join(__dirname, 'admin.html'));
  constructor(private readonly settings: SettingsService) {}

  @Get('api/health')
  health() { return { ok: true, needsSetup: !this.settings.get('setup.completed'), version: VERSION, name: this.settings.get('workspace.name') }; }

  @Get()
  root(@Res() res: Response) { res.writeHead(302, { location: '/admin' }).end(); }

  @Get('setup')
  setup(@Res() res: Response) { res.writeHead(301, { location: '/admin' }).end(); }

  @Get('admin')
  admin(@Res() res: Response) {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer',
      'content-security-policy': "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data: https:" });
    res.end(this.page);
  }
}

@Module({ controllers: [AdminController] })
export class AdminModule {}
