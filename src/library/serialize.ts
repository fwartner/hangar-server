import type { Asset, Client, Project, Shoot, Team } from '../generated/prisma/client';
import { type Db, type Tx, nextSeq } from '../prisma/db.service';
import { iso } from '../common/util';

export type Roll = { roll: string; make: string; model: string; count: number };

/** Camera rolls per shoot: most clips first, ties by first capture. A, B, C… */
export async function rollsFor(db: Db, shootIds: string[]) {
  const out = new Map<string, Roll[]>(shootIds.map((id) => [id, []]));
  if (!shootIds.length) return out;
  const rows = await db.asset.groupBy({ by: ['shootId', 'make', 'model'], where: { shootId: { in: shootIds } },
    _count: { _all: true }, _min: { capturedAt: true } });
  rows.sort((a, b) => b._count._all - a._count._all || +a._min.capturedAt! - +b._min.capturedAt!);
  for (const r of rows) {
    const list = out.get(r.shootId)!;
    list.push({ roll: String.fromCharCode(65 + Math.min(list.length, 25)), make: r.make, model: r.model, count: r._count._all });
  }
  return out;
}

export async function shootsJson(db: Db, shoots: Shoot[]) {
  const ids = shoots.map((s) => s.id);
  const [rolls, aggs] = await Promise.all([rollsFor(db, ids), ids.length
    ? db.asset.groupBy({ by: ['shootId'], where: { shootId: { in: ids } }, _count: { _all: true }, _sum: { duration: true, size: true } })
    : []]);
  const agg = new Map(aggs.map((a) => [a.shootId, a]));
  return shoots.map((r) => {
    const a = agg.get(r.id);
    return {
      id: r.id, name: r.name, place: r.place ?? null, startAt: iso(r.startAt)!, endAt: iso(r.endAt)!,
      cameras: rolls.get(r.id)!, assetCount: a?._count._all ?? 0, runtime: Math.round(a?._sum.duration ?? 0), size: Number(a?._sum.size ?? 0),
      tags: r.tags as string[], folder: r.folder, projectId: r.projectId ?? null, notes: r.notes, createdBy: r.createdById ?? null, seq: r.seq,
    };
  });
}

export function assetJson(r: Asset, rolls: Roll[]) {
  const roll = rolls.find((c) => c.make === r.make && c.model === r.model)?.roll ?? 'A';
  return {
    id: r.id, shootId: r.shootId, kind: r.kind, fileName: r.fileName, relPath: r.relPath, size: Number(r.size), sha256: r.sha256,
    camera: { make: r.make, model: r.model, roll }, capturedAt: iso(r.capturedAt)!, duration: r.duration, width: r.width,
    height: r.height, fps: r.fps, codec: r.codec, bitDepth: r.bitDepth, colorProfile: r.colorProfile,
    gps: r.lat == null ? null : { lat: r.lat, lon: r.lon }, rating: r.rating, rejected: r.rejected, notes: r.notes,
    tags: r.tags as string[], markers: r.markers as { t: number; label: string }[], inPoint: r.inPoint, outPoint: r.outPoint, hasProxy: r.hasProxy, hasPoster: r.hasPoster, archived: r.archived, seq: r.seq,
  };
}
export type AssetJson = ReturnType<typeof assetJson>;

export async function assetsJson(db: Db, assets: Asset[]) {
  const [rolls, counts] = await Promise.all([rollsFor(db, [...new Set(assets.map((a) => a.shootId))]), assets.length
    ? db.comment.groupBy({ by: ['assetId'], where: { assetId: { in: assets.map((a) => a.id) } }, _count: { _all: true } }) : []]);
  const n = new Map(counts.map((c) => [c.assetId, c._count._all]));
  return assets.map((a) => ({ ...assetJson(a, rolls.get(a.shootId)!), comments: n.get(a.id) ?? 0 }));
}

export async function getShoot(db: Db, id: string) {
  const s = await db.shoot.findUnique({ where: { id } });
  return s ? (await shootsJson(db, [s]))[0] : undefined;
}

export async function getAsset(db: Db, id: string) {
  const a = await db.asset.findUnique({ where: { id } });
  return a ? (await assetsJson(db, [a]))[0] : undefined;
}

export async function assetsOfShoot(db: Db, shootId: string) {
  return assetsJson(db, await db.asset.findMany({ where: { shootId }, orderBy: { capturedAt: 'asc' } }));
}

export async function teamsJson(db: Db, teams: Team[]) {
  const members = await db.teamMember.findMany({ where: { teamId: { in: teams.map((t) => t.id) } }, include: { user: true, customRole: true },
    orderBy: { user: { name: 'asc' } } });
  return teams.map((t) => ({ id: t.id, name: t.name, color: t.color ?? null, seq: t.seq,
    members: members.filter((m) => m.teamId === t.id).map((m) => ({ userId: m.userId, name: m.user.name, email: m.user.email, role: m.role, roleId: m.roleId, roleName: m.customRole?.name ?? null })) }));
}

export const clientJson = (c: Client) => ({ id: c.id, name: c.name, contact: c.contact, email: c.email, phone: c.phone,
  notes: c.notes, portal: c.portal, teamId: c.teamId ?? null, seq: c.seq });

export async function projectsJson(db: Db, projects: Project[]) {
  const ids = projects.map((p) => p.id);
  const shoots = ids.length ? await db.shoot.findMany({ where: { projectId: { in: ids } }, select: { id: true, projectId: true } }) : [];
  const aggs = shoots.length ? await db.asset.groupBy({ by: ['shootId'], where: { shootId: { in: shoots.map((s) => s.id) } },
    _count: { _all: true }, _sum: { size: true } }) : [];
  const agg = new Map(aggs.map((a) => [a.shootId, a]));
  return projects.map((p) => {
    const mine = shoots.filter((s) => s.projectId === p.id);
    return { id: p.id, name: p.name, clientId: p.clientId ?? null, teamId: p.teamId, status: p.status, startsOn: p.startsOn ?? null,
      dueOn: p.dueOn ?? null, description: p.description, color: p.color ?? null, tags: p.tags as string[],
      shootCount: mine.length, clipCount: mine.reduce((n, s) => n + (agg.get(s.id)?._count._all ?? 0), 0),
      size: mine.reduce((n, s) => n + Number(agg.get(s.id)?._sum.size ?? 0), 0), seq: p.seq };
  });
}

/** Bump a shoot and all its assets: camera rolls and totals may have shifted. `alsoProject` = the project a shoot just left. */
export async function touchShoot(tx: Tx, shootId: string, alsoProject: string | null = null) {
  const seq = await nextSeq(tx);
  const s = await tx.shoot.update({ where: { id: shootId }, data: { seq } });
  await tx.asset.updateMany({ where: { shootId }, data: { seq } });
  const projects = [s.projectId, alsoProject].filter((x): x is string => !!x);
  if (projects.length) await tx.project.updateMany({ where: { id: { in: projects } }, data: { seq } });
}
