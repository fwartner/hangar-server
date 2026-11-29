import { Body, Controller, Get, Module, Param, Put, Query } from '@nestjs/common';
import { Allow } from 'class-validator';
import { CurrentUser } from '../auth/auth.guard';
import { fail } from '../common/util';
import { PermissionsService, type User } from '../permissions/permissions.service';
import { DbService } from '../prisma/db.service';

export type Segment = { t: number; end: number; text: string };
export type Label = { t: number; end: number; label: string };
export type Moment = { t: number; kind: 'speech' | 'picture'; text: string };

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v * 100) / 100 : null);

/** Keeps well-formed entries only, capped, so a broken indexer cannot store junk. */
export function cleanSegments(v: unknown, max = 5000): Segment[] {
  if (!Array.isArray(v)) return [];
  return v.slice(0, max).flatMap((x: any) => {
    const t = num(x?.t), end = num(x?.end) ?? t, text = typeof x?.text === 'string' ? x.text.trim().slice(0, 500) : '';
    return t === null || !text ? [] : [{ t, end: Math.max(t, end!), text }];
  });
}

export function cleanLabels(v: unknown, max = 2000): Label[] {
  return cleanSegments((Array.isArray(v) ? v : []).map((x: any) => ({ ...x, text: x?.label })), max)
    .map(({ t, end, text }) => ({ t, end, label: text.slice(0, 60) }));
}

/** The transcript lines and picture labels that contain any of the search words, earliest first. */
export function moments(transcript: Segment[], labels: Label[], words: string[], max = 5): Moment[] {
  if (!words.length) return [];
  const hit = (s: string) => { const l = s.toLowerCase(); return words.some((w) => l.includes(w)); };
  return [
    ...transcript.filter((s) => hit(s.text)).map((s) => ({ t: s.t, kind: 'speech' as const, text: s.text })),
    ...labels.filter((l) => hit(l.label)).map((l) => ({ t: l.t, kind: 'picture' as const, text: l.label })),
  ].sort((a, b) => a.t - b.t).slice(0, max);
}

class AnalysisDto { @Allow() engine?: unknown; @Allow() transcript?: unknown; @Allow() labels?: unknown; }

/**
 * Speech and picture indexes made by the apps (the Mac runs the models; the server only stores and searches).
 * Indexing changes what search finds, so it needs the same right as editing the clip.
 */
@Controller('api')
export class AnalysisController {
  constructor(private readonly db: DbService, private readonly perms: PermissionsService) {}

  private async asset(user: User, id: string, action: 'shoot.view' | 'shoot.edit') {
    const a = await this.db.asset.findUnique({ where: { id }, include: { shoot: true } });
    if (!a) throw fail(404, 'Clip not found');
    await this.perms.require(user, action, { shoot: a.shoot });
    return a;
  }

  /** Clips with a proxy and no index from `engine` yet, that the caller may index. Newest first. */
  @Get('analysis/pending')
  async pending(@CurrentUser() user: User, @Query('engine') engine = '', @Query('limit') limit?: string) {
    const take = Math.min(Math.max(Number(limit) || 20, 1), 100);
    const rows = await this.db.asset.findMany({
      where: { hasProxy: true, shoot: this.perms.shootWhere(user), OR: [{ analysis: null }, { analysis: { engine: { not: String(engine) } } }] },
      include: { shoot: true }, orderBy: { capturedAt: 'desc' }, take: take * 3,
    });
    const editable = new Map<string, boolean>();
    const out: { id: string; fileName: string; duration: number | null }[] = [];
    for (const a of rows) {
      if (!editable.has(a.shootId)) editable.set(a.shootId, await this.perms.can(user, 'shoot.edit', { shoot: a.shoot }));
      if (editable.get(a.shootId)) out.push({ id: a.id, fileName: a.fileName, duration: a.duration });
      if (out.length === take) break;
    }
    const left = await this.db.asset.count({
      where: { hasProxy: true, shoot: this.perms.shootWhere(user), OR: [{ analysis: null }, { analysis: { engine: { not: String(engine) } } }] } });
    return { clips: out, left };
  }

  @Get('assets/:id/analysis')
  async get(@CurrentUser() user: User, @Param('id') id: string) {
    await this.asset(user, id, 'shoot.view');
    const r = await this.db.assetAnalysis.findUnique({ where: { assetId: id } });
    return r ? { engine: r.engine, transcript: r.transcript, labels: r.labels, updatedAt: r.updatedAt } : { engine: null, transcript: [], labels: [] };
  }

  @Put('assets/:id/analysis')
  async put(@CurrentUser() user: User, @Param('id') id: string, @Body() b: AnalysisDto) {
    await this.asset(user, id, 'shoot.edit');
    const engine = typeof b.engine === 'string' ? b.engine.trim().slice(0, 40) : '';
    if (!engine) throw fail(400, 'engine required');
    const transcript = cleanSegments(b.transcript), labels = cleanLabels(b.labels);
    const text = [...transcript.map((s) => s.text), ...new Set(labels.map((l) => l.label))].join(' ');
    const data = { engine, transcript, labels, text };
    await this.db.assetAnalysis.upsert({ where: { assetId: id }, create: { assetId: id, ...data }, update: data });
    return { engine, transcript: transcript.length, labels: labels.length };
  }
}

@Module({ controllers: [AnalysisController] })
export class AnalysisModule {}
