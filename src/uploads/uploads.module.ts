import { Body, Controller, Head, HttpCode, Module, Param, Patch, Post, Req, Res } from '@nestjs/common';
import { Allow, IsInt, IsString, Min } from 'class-validator';
import type { Request, Response } from 'express';
import { createWriteStream } from 'node:fs';
import { mkdir, rename, stat, unlink, utimes } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { HttpException } from '@nestjs/common';
import { CurrentUser } from '../auth/auth.guard';
import { fail, str } from '../common/util';
import { config } from '../config';
import { sha256 } from '../import/files';
import { ImportModule, ImportService } from '../import/import.service';
import type { User } from '../permissions/permissions.service';
import { DbService } from '../prisma/db.service';
import { SettingsService } from '../settings/settings.service';

const required = { message: 'name and size required' };
class CreateUploadDto {
  @IsString(required) name!: string;
  @IsInt(required) @Min(1, required) size!: number;
  @Allow() modifiedAt?: unknown;
}

const partPath = (id: string) => join(config.uploads, `${id}.part`);
const offsetOf = async (id: string) => (await stat(partPath(id)).catch(() => ({ size: 0 }))).size;

/** Resumable, tus-like uploads: POST announces, HEAD tells the offset, PATCH appends raw bytes (body not parsed). */
@Controller('api/uploads')
export class UploadsController {
  constructor(private readonly db: DbService, private readonly importer: ImportService, private readonly settings: SettingsService) {}

  private async upload(user: User, id: string) {
    const u = await this.db.upload.findFirst({ where: { id, userId: user.id } });
    if (!u) throw fail(404, 'Upload not found');
    return u;
  }

  @Post() @HttpCode(200)
  async create(@CurrentUser() user: User, @Body() b: CreateUploadDto) {
    const name = str(b.name, 255)?.replace(/[\/\\]/g, '_');
    if (!name || name.startsWith('.') || !Number.isSafeInteger(b.size)) throw fail(400, 'name and size required');
    const maxGb = this.settings.get('uploads.maxFileGb');
    if (maxGb && b.size > maxGb * 1e9) throw fail(413, `Files can be at most ${maxGb} GB on this server`);
    await mkdir(config.uploads, { recursive: true });
    const modifiedAt = typeof b.modifiedAt === 'string' && !isNaN(Date.parse(b.modifiedAt)) ? new Date(b.modifiedAt) : null;
    const u = await this.db.upload.create({ data: { name, size: BigInt(b.size), userId: user.id, modifiedAt } });
    return { id: u.id, offset: 0 };
  }

  @Head(':id')
  async offset(@CurrentUser() user: User, @Param('id') id: string, @Res() res: Response) {
    const u = await this.upload(user, id);
    res.writeHead(200, { 'upload-offset': await offsetOf(u.id), 'upload-length': Number(u.size), 'cache-control': 'no-store' }).end();
  }

  @Patch(':id')
  async append(@CurrentUser() user: User, @Param('id') id: string, @Req() req: Request, @Res() res: Response) {
    const u = await this.upload(user, id), total = Number(u.size), offset = await offsetOf(u.id);
    if (Number(req.headers['upload-offset']) !== offset) throw fail(409, `Offset mismatch, resume at ${offset}`);
    let written = offset;
    await pipeline(req, async function* (src) {
      for await (const chunk of src) {
        written += chunk.length;
        if (written > total) throw fail(413, 'More bytes than announced');
        yield chunk;
      }
    }, createWriteStream(partPath(u.id), { flags: 'a' }))
      .catch((e) => { if (e instanceof HttpException) throw e; }); // dropped connection: keep what arrived, client resumes
    const size = await offsetOf(u.id);
    const headers: Record<string, string | number> = { 'upload-offset': size };
    if (size === total) {
      // The client's SHA-256 of the whole file (sent with the request that finishes it): a changed byte fails the upload.
      const claimed = String(req.headers['upload-sha256'] ?? '').toLowerCase();
      if (claimed) {
        const hash = await sha256(partPath(u.id));
        if (hash !== claimed) {
          await unlink(partPath(u.id)).catch(() => {});
          await this.db.upload.delete({ where: { id: u.id } });
          throw fail(422, 'The file arrived changed (checksum mismatch). Upload it again.');
        }
        headers['upload-sha256'] = hash;
      }
      const dir = join(config.staging, u.id), file = join(dir, u.name);
      await mkdir(dir, { recursive: true });
      await rename(partPath(u.id), file);
      // Files without a capture date inside fall back to their modification date: keep the one from the client.
      if (u.modifiedAt) await utimes(file, u.modifiedAt, u.modifiedAt).catch(() => {});
      await this.db.upload.delete({ where: { id: u.id } });
      await this.importer.enqueue(file, u.userId); // new shoots from this upload start in the uploader's Inbox
    }
    res.writeHead(204, headers).end();
  }
}

@Module({ imports: [ImportModule], controllers: [UploadsController] })
export class UploadsModule {}
