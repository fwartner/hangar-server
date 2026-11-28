import { Body, Controller, Delete, Get, HttpCode, Module, Param, Patch, Post } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Allow } from 'class-validator';
import { CurrentUser } from '../auth/auth.guard';
import { fail, str } from '../common/util';
import { Events } from '../events';
import type { Comment } from '../generated/prisma/client';
import { PermissionsService, type User } from '../permissions/permissions.service';
import { DbService, nextSeq } from '../prisma/db.service';

class CommentDto { @Allow() body?: unknown; @Allow() timecode?: unknown; @Allow() drawing?: unknown; @Allow() parentId?: unknown; @Allow() resolved?: unknown; }

/** `@Mia Becker`, `@mia` (first name) or `@mia@studio.de` → ids of the given users that the text names. */
export function findMentions(body: string, users: { id: string; name: string; email: string }[]) {
  const text = body.toLowerCase();
  return users.filter((u) => {
    const names = [u.email, u.name, u.name.split(/\s+/)[0]].filter((n) => n && n.length > 1).map((n) => n.toLowerCase());
    return names.some((n) => {
      for (let i = text.indexOf(`@${n}`); i >= 0; i = text.indexOf(`@${n}`, i + 1)) {
        if (!/[\p{L}\p{N}]/u.test(text[i + n.length + 1] ?? '')) return true;
      }
      return false;
    });
  }).map((u) => u.id);
}

/** Frame-accurate team comments on clips (internal: clients never see them). */
@Controller('api')
export class CommentsController {
  constructor(private readonly db: DbService, private readonly perms: PermissionsService, private readonly events: EventEmitter2) {}

  private async asset(id: string, user: User, action: 'shoot.view' | 'shoot.edit' = 'shoot.view') {
    const a = await this.db.asset.findUnique({ where: { id }, include: { shoot: true } });
    if (!a) throw fail(404, 'Clip not found');
    await this.perms.require(user, action, { shoot: a.shoot });
    return a;
  }

  private async json(list: Comment[]) {
    const ids = [...new Set(list.map((c) => c.authorId).filter((x): x is string => !!x))];
    const names = new Map((await this.db.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
    return list.map((c) => ({ id: c.id, assetId: c.assetId, parentId: c.parentId, author: c.authorId ? { id: c.authorId, name: names.get(c.authorId) ?? 'Former member' } : null,
      body: c.body, timecode: c.timecode, drawing: c.drawing ?? null, mentions: c.mentions as string[], resolved: c.resolved, createdAt: c.createdAt.toISOString(), updatedAt: c.updatedAt.toISOString() }));
  }

  /** Bumps the clip's seq so the apps' sync picks up the new comment count. */
  private async touch(assetId: string, shootId: string) {
    await this.db.tx(async (tx) => {
      const seq = await nextSeq(tx);
      await tx.asset.update({ where: { id: assetId }, data: { seq } });
      await tx.shoot.update({ where: { id: shootId }, data: { seq } });
    });
  }

  @Get('assets/:id/comments')
  async list(@CurrentUser() user: User, @Param('id') id: string) {
    await this.asset(id, user);
    return this.json(await this.db.comment.findMany({ where: { assetId: id }, orderBy: { createdAt: 'asc' } }));
  }

  @Post('assets/:id/comments') @HttpCode(200)
  async create(@CurrentUser() user: User, @Param('id') id: string, @Body() b: CommentDto) {
    const a = await this.asset(id, user);
    const body = str(b.body, 4000)?.trim();
    if (!body) throw fail(400, 'Write something first');
    const timecode = b.timecode == null ? null : Number(b.timecode);
    if (timecode != null && (!Number.isFinite(timecode) || timecode < 0)) throw fail(400, 'Timecode must be seconds from the start of the clip');
    const parentId = b.parentId ? String(b.parentId) : null;
    if (parentId && !(await this.db.comment.findFirst({ where: { id: parentId, assetId: id } }))) throw fail(404, 'Comment not found');
    // Only people who can see this clip can be mentioned.
    const people = await this.db.user.findMany({ where: { active: true }, select: { id: true, name: true, email: true, role: true } });
    const visible = [];
    for (const p of people) if (await this.perms.can({ ...p, role: p.role as User['role'], mustChangePassword: false, tokenId: '' }, 'shoot.view', { shoot: a.shoot })) visible.push(p);
    const mentions = findMentions(body, visible);
    // Up to 40 strokes of 400 points, coordinates rounded to 0..1 of the picture.
    const drawing = Array.isArray(b.drawing) ? b.drawing.slice(0, 40).map((st: unknown) => Array.isArray(st) ? st.slice(0, 400)
      .filter((p: any) => Array.isArray(p) && p.every((n: unknown) => typeof n === 'number' && n >= 0 && n <= 1)).map((p: number[]) => [Math.round(p[0] * 1000) / 1000, Math.round(p[1] * 1000) / 1000]) : [])
      .filter((st: unknown[]) => st.length > 1) : null;
    const c = await this.db.comment.create({ data: { assetId: id, parentId, authorId: user.id, body, timecode, mentions, ...(drawing?.length ? { drawing } : {}) } });
    await this.touch(id, a.shootId);
    this.events.emit(Events.commentCreated, { commentId: c.id, assetId: id, shootId: a.shootId, userId: user.id, mentions });
    return (await this.json([c]))[0];
  }

  @Patch('comments/:id')
  async update(@CurrentUser() user: User, @Param('id') id: string, @Body() b: CommentDto) {
    const c = await this.db.comment.findUnique({ where: { id } });
    if (!c) throw fail(404, 'Comment not found');
    const a = await this.asset(c.assetId, user);
    const body = b.body === undefined ? undefined : str(b.body, 4000)?.trim();
    if (body !== undefined && c.authorId !== user.id) throw fail(403, 'Only the author can edit a comment');
    if (body === '') throw fail(400, 'Write something first');
    const resolved = typeof b.resolved === 'boolean' ? b.resolved : undefined;
    if (resolved !== undefined) await this.perms.require(user, 'shoot.edit', { shoot: a.shoot });
    const out = await this.db.comment.update({ where: { id }, data: { body, resolved } });
    await this.touch(c.assetId, a.shootId);
    if (resolved && !c.resolved) this.events.emit(Events.commentResolved, { commentId: id, assetId: c.assetId, shootId: a.shootId, userId: user.id });
    return (await this.json([out]))[0];
  }

  @Delete('comments/:id') @HttpCode(204)
  async remove(@CurrentUser() user: User, @Param('id') id: string) {
    const c = await this.db.comment.findUnique({ where: { id } });
    if (!c) throw fail(404, 'Comment not found');
    const a = await this.asset(c.assetId, user);
    if (c.authorId !== user.id && !this.perms.isAdmin(user)) throw fail(403, 'Only the author or an admin can delete a comment');
    await this.db.comment.deleteMany({ where: { OR: [{ id }, { parentId: id }] } });
    await this.touch(c.assetId, a.shootId);
  }
}

@Module({ controllers: [CommentsController] })
export class CommentsModule {}
