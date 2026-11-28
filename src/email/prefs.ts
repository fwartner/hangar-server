import { fail } from '../common/util';

/** Emails a person can turn on or off for themselves (the admin list in Settings > Email is the ceiling). */
export const PERSONAL_KINDS = {
  'comment.mention': 'I was mentioned in a comment',
  'task.assigned': 'A task was given to me',
  'delivery.decision': 'A client approved or asked for changes on my delivery',
  'share.created': 'A share link I made is ready',
  'trash.deleted': 'Footage moved to the Trash (admins)',
  'import.failed': 'An import failed (admins)',
} as const;
export type PersonalKind = keyof typeof PERSONAL_KINDS;

/** What the daily digest can summarise, by activity kind. */
export const DIGEST_GROUPS = {
  comments: { label: 'Comments and mentions', match: (k: string) => k.startsWith('comment.') },
  clients: { label: 'Client notes and decisions', match: (k: string) => k === 'delivery.note' || k === 'delivery.decision' },
  imports: { label: 'New footage', match: (k: string) => k === 'upload.imported' },
  work: { label: 'Tasks, shoot days and projects', match: (k: string) => /^(task|shootday|project)\./.test(k) },
  system: { label: 'People, shares and the Trash', match: (k: string) => /^(user|trash|share)\./.test(k) },
} as const;
export type DigestGroup = keyof typeof DIGEST_GROUPS;

export type Prefs = { email: PersonalKind[]; digest: DigestGroup[]; digestAt: string; quietFrom: string | null; quietTo: string | null; lastDigestAt?: string };
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));

/** Stored prefs with defaults: every email on, no digest, no quiet hours. */
export function prefsOf(raw: unknown): Prefs {
  const p = (raw && typeof raw === 'object' ? raw : {}) as Partial<Prefs>;
  return {
    email: Array.isArray(p.email) ? p.email.filter((k): k is PersonalKind => k in PERSONAL_KINDS) : (Object.keys(PERSONAL_KINDS) as PersonalKind[]),
    digest: Array.isArray(p.digest) ? p.digest.filter((k): k is DigestGroup => k in DIGEST_GROUPS) : [],
    digestAt: typeof p.digestAt === 'string' && TIME.test(p.digestAt) ? p.digestAt : '08:00',
    quietFrom: typeof p.quietFrom === 'string' && TIME.test(p.quietFrom) ? p.quietFrom : null,
    quietTo: typeof p.quietTo === 'string' && TIME.test(p.quietTo) ? p.quietTo : null,
    lastDigestAt: typeof p.lastDigestAt === 'string' ? p.lastDigestAt : undefined,
  };
}

/** Validates a PATCH and merges it into the stored prefs. */
export function mergePrefs(raw: unknown, b: Record<string, unknown>): Prefs {
  const p = prefsOf(raw);
  const list = <T extends string>(v: unknown, allowed: Record<string, unknown>, what: string) => {
    if (!Array.isArray(v) || v.some((x) => typeof x !== 'string' || !(x in allowed))) throw fail(400, `Unknown ${what}`);
    return [...new Set(v as T[])];
  };
  const time = (v: unknown, what: string) => {
    if (v === null || v === '') return null;
    if (typeof v !== 'string' || !TIME.test(v)) throw fail(400, `${what} must look like 07:30`);
    return v;
  };
  if (b.email !== undefined) p.email = list<PersonalKind>(b.email, PERSONAL_KINDS, 'email notification');
  if (b.digest !== undefined) p.digest = list<DigestGroup>(b.digest, DIGEST_GROUPS, 'digest topic');
  if (b.digestAt !== undefined) p.digestAt = time(b.digestAt, 'Digest time') ?? '08:00';
  if (b.quietFrom !== undefined) p.quietFrom = time(b.quietFrom, 'Quiet hours start');
  if (b.quietTo !== undefined) p.quietTo = time(b.quietTo, 'Quiet hours end');
  return p;
}

/** True inside quiet hours (they may wrap past midnight, e.g. 20:00 to 07:00). */
export function isQuiet(p: Prefs, now: Date) {
  if (!p.quietFrom || !p.quietTo || p.quietFrom === p.quietTo) return false;
  const t = now.getHours() * 60 + now.getMinutes(), a = minutes(p.quietFrom), b = minutes(p.quietTo);
  return a < b ? t >= a && t < b : t >= a || t < b;
}

/** An immediate email for this kind goes out now. */
export const wantsNow = (p: Prefs, kind: PersonalKind, now: Date) => p.email.includes(kind) && !isQuiet(p, now);

/** The digest is due in its hour, once per day. */
export function digestDue(p: Prefs, now: Date) {
  if (!p.digest.length || now.getHours() !== Number(p.digestAt.slice(0, 2))) return false;
  return !p.lastDigestAt || new Date(p.lastDigestAt).toDateString() !== now.toDateString();
}
