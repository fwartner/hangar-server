import { readFileSync, existsSync } from 'node:fs';

export type ShootLite = { id: string; startAt: string; endAt: string; lat: number | null; lon: number | null };

export function km(a: { lat: number; lon: number }, b: { lat: number; lon: number }) {
  const r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

/**
 * Pick the shoot a new clip belongs to: captured within `gapHours` of a shoot's time range and,
 * when both have GPS, within `gapKm`. Closest in time wins. Null = start a new shoot.
 * ponytail: a clip that bridges two shoots joins the nearer one; merge or split by hand (POST /api/shoots/:id/merge|split).
 */
export function findShoot(shoots: ShootLite[], at: string, gps: { lat: number; lon: number } | null, gapHours: number, gapKm: number) {
  const t = Date.parse(at), gap = gapHours * 3600e3;
  let best: ShootLite | null = null, bestDist = Infinity;
  for (const s of shoots) {
    const start = Date.parse(s.startAt), end = Date.parse(s.endAt);
    if (t < start - gap || t > end + gap) continue;
    if (gps && s.lat != null && s.lon != null && km(gps, { lat: s.lat, lon: s.lon }) > gapKm) continue;
    const dist = t < start ? start - t : t > end ? t - end : 0;
    if (dist < bestDist) { best = s; bestDist = dist; }
  }
  return best;
}

/** Characters that are unsafe in folder names on macOS, Windows or SMB shares. */
export const safeName = (s: string) => s.replace(/[\/\\:*?"<>|\x00-\x1f]/g, '-').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Untitled';

export const day = (iso: string) => iso.slice(0, 10);

export function defaultShootName(place: string | null, at: string) {
  if (place) return place;
  const d = new Date(at);
  return `Shoot ${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })}`;
}

/** "2026/2026-11-05 Alster/Sony FX3" — files keep their original names inside. */
export function shootFolder(startAt: string, name: string) {
  return `${startAt.slice(0, 4)}/${day(startAt)} ${safeName(name)}`;
}

export const cameraFolder = (make: string, model: string) => safeName(model.toLowerCase().startsWith(make.toLowerCase()) ? model : `${make} ${model}`);

type City = { name: string; lat: number; lon: number };
let cities: City[] | null = null;

/**
 * Nearest town from a GeoNames "cities15000.txt" file (tab separated: name at col 1, lat 4, lon 5).
 * Offline on purpose: footage locations never leave the server. Missing file = no place names.
 */
export function placeFor(gps: { lat: number; lon: number } | null, file: string): string | null {
  if (!gps) return null;
  if (cities === null) {
    cities = existsSync(file)
      ? readFileSync(file, 'utf8').split('\n').map((l) => l.split('\t')).filter((c) => c.length > 5)
        .map((c) => ({ name: c[1], lat: Number(c[4]), lon: Number(c[5]) }))
      : [];
  }
  let best: City | null = null, bestKm = 30; // ponytail: linear scan over ~30k towns, microseconds per clip
  for (const c of cities) {
    const d = km(gps, c);
    if (d < bestKm) { best = c; bestKm = d; }
  }
  return best?.name ?? null;
}

export function resetPlaces() { cities = null; }
