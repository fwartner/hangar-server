import { Controller, Get, Module, Query } from '@nestjs/common';
import { CurrentUser } from '../auth/auth.guard';
import type { Prisma } from '../generated/prisma/client';
import { moments, type Label, type Moment, type Segment } from '../analysis/analysis.module';
import { assetsJson, shootsJson } from '../library/serialize';
import { PermissionsService, type User } from '../permissions/permissions.service';
import { ScenesModule, ScenesService } from '../scenes/scenes.module';
import { DbService } from '../prisma/db.service';

/** Words of the query as a prefix tsquery: "alster sun" → "alster:* & sun:*". */
export function toTsQuery(q: string) {
  const words = (q.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).slice(0, 12);
  return { words, ts: words.map((w) => `${w}:*`).join(' & ') };
}

/** Adds the best-matching frame as a "picture" moment (the apps already show and seek to those). */
export const withScene = (m: Moment[], t: number | undefined, q: string): Moment[] =>
  t === undefined || m.some((x) => x.kind === 'picture' && Math.abs(x.t - t) < 1) ? m
    : [...m, { t, kind: 'picture' as const, text: q.trim() }].sort((a, b) => a.t - b.t).slice(0, 5);

const date = (v?: string) => (v && !Number.isNaN(Date.parse(v)) ? new Date(v) : undefined);

/**
 * Full-text search over shoots (name, place, tags, notes) and clips (file name, camera, codec, tags, notes, comments,
 * and what was said or seen in them when a Mac indexed them), plus scene search: clips whose picture matches the words (CLIP).
 * Ranks every row, then applies the user's visibility and the filters through Prisma, so nothing hidden leaks.
 */
// ponytail: tsvectors are computed per query (no index); add a stored tsvector column + GIN index past ~100k clips.
@Controller('api/search')
export class SearchController {
  constructor(private readonly db: DbService, private readonly perms: PermissionsService, private readonly scenes: ScenesService) {}

  @Get()
  async search(@CurrentUser() user: User, @Query() q: Record<string, string | undefined>) {
    const { words, ts } = toTsQuery(q.q ?? '');
    const limit = Math.min(Math.max(Number(q.limit) || 50, 1), 200);
    const from = date(q.from), to = date(q.to), minRating = Number(q.rating) || 0;
    const shootFilter: Prisma.ShootWhereInput = { AND: [this.perms.shootWhere(user),
      q.projectId ? { projectId: q.projectId === 'inbox' ? null : q.projectId } : {},
      from ? { endAt: { gte: from } } : {}, to ? { startAt: { lte: to } } : {}] };

    let shootIds: string[] | undefined, clipIds: string[] | undefined;
    if (ts) {
      const [s, a] = await Promise.all([
        this.db.$queryRaw<{ id: string }[]>`
          SELECT id FROM (SELECT id, to_tsvector('simple', name || ' ' || coalesce(place, '') || ' ' || notes || ' ' || tags::text) AS v FROM shoots) x
          WHERE v @@ to_tsquery('simple', ${ts}) ORDER BY ts_rank(v, to_tsquery('simple', ${ts})) DESC LIMIT 500`,
        this.db.$queryRaw<{ id: string }[]>`
          SELECT id FROM (SELECT a.id, to_tsvector('simple', a.file_name || ' ' || a.make || ' ' || a.model || ' ' || coalesce(a.codec, '') || ' '
            || a.notes || ' ' || a.tags::text || ' ' || coalesce((SELECT string_agg(c.body, ' ') FROM comments c WHERE c.asset_id = a.id), '')
            || ' ' || coalesce((SELECT x.text FROM asset_analysis x WHERE x.asset_id = a.id), '')) AS v FROM assets a) x
          WHERE v @@ to_tsquery('simple', ${ts}) ORDER BY ts_rank(v, to_tsquery('simple', ${ts})) DESC LIMIT 500`,
      ]);
      shootIds = s.map((r) => r.id); clipIds = a.map((r) => r.id);
    }
    // Scene matches come after the text matches; a broken model never breaks search.
    const scenes = ts ? await this.scenes.search(q.q!).catch((e) => { console.error('scene search', e); return []; }) : [];
    const seen = new Map(scenes.map((h) => [h.assetId, h.t]));
    if (clipIds) clipIds = [...new Set([...clipIds, ...scenes.map((h) => h.assetId)])];
    const rank = (ids?: string[]) => (ids ? new Map(ids.map((id, i) => [id, i])) : null);
    const sr = rank(shootIds), cr = rank(clipIds);

    const shoots = await this.db.shoot.findMany({ where: { AND: [shootFilter, shootIds ? { id: { in: shootIds } } : {}] },
      orderBy: { startAt: 'desc' }, take: sr ? 500 : limit });
    const clips = await this.db.asset.findMany({ where: { AND: [{ shoot: shootFilter }, clipIds ? { id: { in: clipIds } } : {},
      q.cameraModel ? { model: q.cameraModel } : {}, minRating ? { rating: { gte: minRating } } : {}, from ? { capturedAt: { gte: from } } : {},
      to ? { capturedAt: { lte: to } } : {}] }, include: { shoot: { select: { name: true } } }, orderBy: { capturedAt: 'desc' }, take: cr ? 500 : limit });

    // Best match first; ties keep newest first (the stable sort keeps the date order).
    if (sr) shoots.sort((a, b) => sr.get(a.id)! - sr.get(b.id)!);
    if (cr) clips.sort((a, b) => cr.get(a.id)! - cr.get(b.id)!);
    const pick = shoots.slice(0, limit), pickClips = clips.slice(0, limit);
    const hit = (v: unknown) => words.length > 0 && words.some((w) => String(v ?? '').toLowerCase().includes(w));
    const shootOut = (await shootsJson(this.db, pick)).map((s) => ({ ...s,
      matched: (['name', 'place', 'notes', 'tags'] as const).filter((f) => hit(f === 'tags' ? s.tags.join(' ') : s[f])) }));
    const names = new Map(pickClips.map((c) => [c.id, c.shoot.name]));
    // Where in the clip the words were said or seen (from the apps' speech and picture index).
    const found = new Map((await this.db.assetAnalysis.findMany({ where: { assetId: { in: pickClips.map((c) => c.id) } } }))
      .map((r) => [r.assetId, moments(r.transcript as Segment[], r.labels as Label[], words)]));
    const clipOut = (await assetsJson(this.db, pickClips.map(({ shoot, ...a }) => a)))
      .map((a) => ({ ...a, shootName: names.get(a.id) ?? '', moments: withScene(found.get(a.id) ?? [], seen.get(a.id), q.q ?? '') }));
    return { shoots: shootOut, clips: clipOut };
  }
}

@Module({ imports: [ScenesModule], controllers: [SearchController] })
export class SearchModule {}
