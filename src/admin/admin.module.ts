import { Controller, Get, Module, Param, Res } from '@nestjs/common';
import type { Response } from 'express';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Public } from '../auth/auth.guard';
import { SettingsService } from '../settings/settings.service';

export const VERSION = '0.4.0';

@Public() @Controller()
export class AdminController {
  private readonly page = readFileSync(join(__dirname, 'admin.html'));
  private readonly files: Record<string, [Buffer, string]> = Object.fromEntries([['page.js', 'text/javascript; charset=utf-8'], ['app.js', 'text/javascript; charset=utf-8'], ['work.js', 'text/javascript; charset=utf-8'], ['tool.js', 'text/javascript; charset=utf-8'],
    ...['geist-latin', 'geist-latin-ext', 'geist-mono-latin', 'geist-mono-latin-ext'].map((f) => [`${f}.woff2`, 'font/woff2'])].map(([f, t]) => [f, [readFileSync(join(__dirname, f)), t]]));
  constructor(private readonly settings: SettingsService) {}

  @Get('api/health')
  health() { return { ok: true, needsSetup: !this.settings.get('setup.completed'), version: VERSION, name: this.settings.get('workspace.name') }; }

  @Get()
  root(@Res() res: Response) { res.writeHead(302, { location: '/admin' }).end(); }

  @Get('setup')
  setup(@Res() res: Response) { res.writeHead(301, { location: '/admin' }).end(); }

  @Get('admin')
  admin(@Res() res: Response) {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache', 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer',
      'content-security-policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data: https:; media-src 'self'" });
    res.end(this.page);
  }

  @Get('admin/:file')
  app(@Param('file') file: string, @Res() res: Response) {
    const hit = this.files[file];
    if (!hit) return res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found');
    res.writeHead(200, { 'content-type': hit[1], 'cache-control': file.endsWith('.woff2') ? 'public, max-age=31536000, immutable' : 'no-cache' });
    res.end(hit[0]);
  }
}

@Module({ controllers: [AdminController] })
export class AdminModule {}
