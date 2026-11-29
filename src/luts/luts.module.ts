import { Body, Controller, Delete, Get, HttpCode, Module, Param, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { CurrentUser } from '../auth/auth.guard';
import { fail } from '../common/util';
import { PermissionsService, type User } from '../permissions/permissions.service';
import { DbService } from '../prisma/db.service';

/**
 * Checks a .cube file: a 3D LUT (LUT_3D_SIZE 2–65), domain 0–1, exactly size³ rows of three numbers.
 * Returns the size, or throws a message people can act on.
 */
export function checkCube(text: string): number {
  let size = 0, rows = 0;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || line.startsWith('TITLE')) continue;
    const [key, ...rest] = line.split(/\s+/);
    if (key === 'LUT_3D_SIZE') { size = Number(rest[0]); continue; }
    if (key === 'LUT_1D_SIZE') throw new Error('This is a 1D LUT; Hangar needs a 3D LUT (LUT_3D_SIZE).');
    if (key === 'DOMAIN_MIN' || key === 'DOMAIN_MAX') {
      const want = key === 'DOMAIN_MIN' ? 0 : 1;
      if (rest.map(Number).some((v) => v !== want)) throw new Error(`${key} must be ${want} ${want} ${want}.`);
      continue;
    }
    if (/^[A-Z_]+$/.test(key)) continue; // other keywords (LUT_IN_VIDEO_RANGE, …)
    const v = line.split(/\s+/).map(Number);
    if (v.length !== 3 || v.some((n) => !Number.isFinite(n))) throw new Error(`Line "${line.slice(0, 40)}" is not three numbers.`);
    rows++;
  }
  if (!Number.isInteger(size) || size < 2 || size > 65) throw new Error('LUT_3D_SIZE is missing or not between 2 and 65.');
  if (rows !== size ** 3) throw new Error(`A ${size}-point LUT has ${size ** 3} rows; this file has ${rows}.`);
  return size;
}

/** Viewing LUTs per colour profile: admins upload them, everyone signed in reads them (the players apply them). */
@Controller('api/luts')
export class LutsController {
  constructor(private readonly db: DbService, private readonly perms: PermissionsService) {}

  @Get()
  async list() {
    return (await this.db.lut.findMany({ select: { profile: true, name: true, size: true, updatedAt: true }, orderBy: { profile: 'asc' } }));
  }

  @Get(':profile')
  async get(@Param('profile') profile: string, @Res() res: Response) {
    const lut = await this.db.lut.findUnique({ where: { profile } });
    if (!lut) throw fail(404, 'No LUT for this profile');
    res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' }).end(lut.cube);
  }

  /** Body: the .cube file as text. `?name=` keeps its file name. */
  @Put(':profile')
  async put(@CurrentUser() user: User, @Param('profile') profile: string, @Query('name') name: string | undefined, @Body() body: unknown) {
    if (!this.perms.isAdmin(user)) throw fail(403, 'Only admins set viewing LUTs');
    const key = profile.trim().slice(0, 40);
    if (!key) throw fail(400, 'profile required');
    const cube = typeof body === 'string' ? body : '';
    let size: number;
    try { size = checkCube(cube); } catch (e: any) { throw fail(400, e.message); }
    const data = { name: (name ?? `${key}.cube`).slice(0, 120), size, cube };
    await this.db.lut.upsert({ where: { profile: key }, create: { profile: key, ...data }, update: data });
    return { profile: key, name: data.name, size };
  }

  @Delete(':profile') @HttpCode(204)
  async remove(@CurrentUser() user: User, @Param('profile') profile: string) {
    if (!this.perms.isAdmin(user)) throw fail(403, 'Only admins set viewing LUTs');
    await this.db.lut.deleteMany({ where: { profile } });
  }
}

@Module({ controllers: [LutsController] })
export class LutsModule {}
