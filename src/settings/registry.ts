/**
 * Every setting an admin can change from the server (web admin + /api/admin/settings). One entry per key:
 * group, type, default, validation, secret?, env var (when set it wins and the setting is locked), description.
 */
export type Group = 'workspace' | 'storage' | 'import' | 'uploads' | 'shares' | 'security' | 'team' | 'email' | 'integrations' | 'setup';
export const GROUPS: { id: Group; label: string }[] = [
  { id: 'workspace', label: 'Workspace & branding' }, { id: 'storage', label: 'Storage' }, { id: 'import', label: 'Import' },
  { id: 'uploads', label: 'Uploads' }, { id: 'shares', label: 'Share links' }, { id: 'security', label: 'Security' },
  { id: 'team', label: 'Team' }, { id: 'email', label: 'Email' }, { id: 'integrations', label: 'Integrations' },
  { id: 'setup', label: 'Setup' },
];

type Base = { group: Group; label: string; description: string; env?: string; secret?: boolean; hidden?: boolean; labels?: Record<string, string> };
export type Def =
  | Base & { type: 'string'; default: string; max: number; pattern?: RegExp; patternHint?: string; multiline?: boolean }
  | Base & { type: 'number'; default: number; min: number; max: number; integer?: boolean }
  | Base & { type: 'boolean'; default: boolean }
  | Base & { type: 'enum'; default: string; options: readonly string[] }
  | Base & { type: 'list'; default: readonly string[]; options: readonly string[] };

const string = (group: Group, label: string, description: string, d: string, o: Partial<Extract<Def, { type: 'string' }>> = {}) =>
  ({ type: 'string', group, label, description, default: d, max: 500, ...o }) as const;
const number = (group: Group, label: string, description: string, d: number, min: number, max: number, o: Partial<Base> & { integer?: boolean } = {}) =>
  ({ type: 'number', group, label, description, default: d, min, max, ...o }) as const;
const bool = (group: Group, label: string, description: string, d: boolean, o: Partial<Base> = {}) =>
  ({ type: 'boolean', group, label, description, default: d, ...o }) as const;
const oneOf = <const T extends string>(group: Group, label: string, description: string, options: readonly T[], d: NoInfer<T>, o: Partial<Base> = {}) =>
  ({ type: 'enum', group, label, description, options, default: d as T, ...o }) as const;
const list = <const T extends string>(group: Group, label: string, description: string, options: readonly T[], d: NoInfer<T>[], o: Partial<Base> = {}) =>
  ({ type: 'list', group, label, description, options, default: d as readonly T[], ...o }) as const;

const URL_RE = /^https?:\/\/[^\s/]+(\/\S*)?$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const NOTIFICATION_KINDS = ['share.created', 'trash.deleted', 'import.failed', 'comment.mention', 'task.assigned'] as const;

export const REGISTRY = {
  'workspace.name': string('workspace', 'Workspace name', 'Shown in the apps, the web admin, share pages and emails.', 'Hangar', { max: 80 }),
  'workspace.publicUrl': string('workspace', 'Public URL', 'Address the apps and share links use from outside, e.g. https://hangar.your-tailnet.ts.net.', '',
    { env: 'HANGAR_PUBLIC_URL', max: 300, pattern: URL_RE, patternHint: 'an http(s) URL' }),
  'workspace.logo': string('workspace', 'Logo', 'Logo as an https URL or a data:image/… URL (keep it small, max 300 KB).', '',
    { max: 400_000, pattern: /^(https:\/\/\S+|data:image\/(png|jpeg|svg\+xml|webp);base64,[A-Za-z0-9+/=]+)$/, patternHint: 'an https or data:image URL' }),
  'workspace.accentColor': string('workspace', 'Colour on client pages', 'Buttons and links on the share pages your clients open.', '#FF6A2B',
    { max: 7, pattern: /^#[0-9a-fA-F]{6}$/, patternHint: 'a #RRGGBB color' }),
  'workspace.emailLanguage': oneOf('workspace', 'Client email language', 'Language of emails sent to clients and team members.', ['en', 'de'], 'en',
    { labels: { en: 'English', de: 'German' } }),
  'workspace.businessAddress': string('workspace', 'Business address', 'Printed in the footer of emails and share pages.', '', { max: 500, multiline: true }),

  'storage.freePath': string('storage', 'Free-space folder', 'Folder whose disk the "free" number reports. Empty = the library. Use /cache when the library is object storage.', '',
    { env: 'HANGAR_FREE_PATH', max: 500, pattern: /^\//, patternHint: 'an absolute path' }),
  'storage.trashDays': number('storage', 'Trash retention (days)', 'Days deleted footage stays restorable in the Trash before it is removed for good.', 30, 1, 3650,
    { env: 'HANGAR_TRASH_DAYS', integer: true }),

  'import.shootGapHours': number('import', 'Shoot gap (hours)', 'Clips further apart in time than this start a new shoot.', 3, 0.25, 168, { env: 'HANGAR_SHOOT_GAP_HOURS' }),
  'import.shootGapKm': number('import', 'Shoot gap (km)', 'Clips further apart than this distance start a new shoot.', 5, 0.1, 1000, { env: 'HANGAR_SHOOT_GAP_KM' }),
  'import.proxyHeight': number('import', 'Proxy resolution', 'Height in pixels of the H.264 proxies made for playback (short side).', 1080, 360, 2160,
    { env: 'HANGAR_PROXY_HEIGHT', integer: true }),
  'import.concurrency': number('import', 'Import workers', 'Files imported at the same time. ffmpeg already uses every core: raise only on big machines.', 1, 1, 8,
    { env: 'HANGAR_IMPORT_CONCURRENCY', integer: true }),
  'import.ingestSettleSeconds': number('import', 'Ingest settle time (s)', 'Seconds a file in the ingest folder must stay unchanged before import.', 10, 0, 3600,
    { env: 'HANGAR_INGEST_SETTLE', integer: true }),
  'import.sceneSearch': bool('import', 'Scene search', 'Looks at every clip with an AI model (CLIP, on this server) so search finds what is in the picture, in your own words. Uses CPU in the background.', true,
    { env: 'HANGAR_SCENE_SEARCH' }),
  'import.webdavAddress': string('import', 'WebDAV ingest address', 'Shown to users as where to drop card dumps over WebDAV (display only).', '', { max: 300 }),
  'import.smbAddress': string('import', 'SMB ingest address', 'Shown to users as where to drop card dumps over SMB, e.g. smb://nas/ingest (display only).', '', { max: 300 }),

  'uploads.maxFileGb': number('uploads', 'Max upload size (GB)', 'Largest single file the apps may upload. 0 = no limit.', 0, 0, 10_000),

  'shares.expiryDays': number('shares', 'Default expiry (days)', 'Share links expire after this many days unless the creator picks otherwise. 0 = never.', 0, 0, 3650, { integer: true }),
  'shares.requirePassword': bool('shares', 'Require a password', 'Every new share link needs a password.', false),
  'shares.allowDownloads': bool('shares', 'Allow downloads', 'Share links may offer downloads. Off: links are view-only.', true),
  'shares.watermark': string('shares', 'Watermark text', 'Shown over every clip on share pages. Empty = no watermark.', '', { max: 80 }),

  'security.sessionDays': number('security', 'Session lifetime (days)', 'Sign-ins unused for this many days are signed out. 0 = never.', 0, 0, 3650, { integer: true }),
  'security.passwordMinLength': number('security', 'Minimum password length', 'For new and changed passwords (accounts and share links).', 10, 8, 128, { integer: true }),

  'team.invitesEnabled': bool('team', 'Invitation emails', 'Email new users a sign-in link when an admin creates their account.', true),
  'team.defaultRole': oneOf('team', 'Default role', 'Role of new users when none is picked.', ['member', 'admin'], 'member',
    { labels: { member: 'Member', admin: 'Admin' } }),

  'email.provider': oneOf('email', 'Provider', 'How Hangar sends email. Postmark is recommended.', ['none', 'postmark', 'smtp'], 'none',
    { env: 'HANGAR_EMAIL_PROVIDER', labels: { none: 'No email', postmark: 'Postmark', smtp: 'SMTP server' } }),
  'email.postmarkToken': string('email', 'Postmark server token', 'Server API token from postmarkapp.com.', '', { env: 'HANGAR_POSTMARK_TOKEN', secret: true, max: 200 }),
  'email.smtpHost': string('email', 'SMTP host', 'e.g. smtp.example.com', '', { env: 'HANGAR_SMTP_HOST', max: 200, pattern: /^[A-Za-z0-9.-]+$/, patternHint: 'a host name' }),
  'email.smtpPort': number('email', 'SMTP port', '587 (STARTTLS) or 465 (TLS).', 587, 1, 65535, { env: 'HANGAR_SMTP_PORT', integer: true }),
  'email.smtpUser': string('email', 'SMTP user', 'Leave empty for servers without sign-in.', '', { env: 'HANGAR_SMTP_USER', max: 200 }),
  'email.smtpPassword': string('email', 'SMTP password', 'Password for the SMTP user.', '', { env: 'HANGAR_SMTP_PASSWORD', secret: true, max: 200 }),
  'email.fromAddress': string('email', 'From address', 'Sender address; must be verified with your provider.', '',
    { env: 'HANGAR_EMAIL_FROM', max: 200, pattern: EMAIL_RE, patternHint: 'an email address' }),
  'email.senderName': string('email', 'Sender name', 'Name shown as the sender. Empty = workspace name.', '', { max: 80 }),
  'email.notifications': list('email', 'Notifications', 'Who gets an email when something happens.',
    NOTIFICATION_KINDS, ['trash.deleted', 'import.failed', 'comment.mention', 'task.assigned'], { labels: {
      'share.created': 'A share link is created (the creator gets the link)',
      'trash.deleted': 'Footage moves to the Trash (admins)',
      'import.failed': 'An import fails (admins)',
      'comment.mention': 'Someone mentions you in a comment',
      'task.assigned': 'A task is assigned to you' } }),

  'integrations.mcpEnabled': bool('integrations', 'MCP server', 'Let AI assistants find shoots, rate clips, file shoots and create share links at /mcp, signed in with a Hangar token.', false, { env: 'HANGAR_MCP' }),
  'integrations.pusheeRestKey': string('integrations', 'Pushee REST key', 'Project REST key (sk_…) from pushee.io. Set: the iPhone app gets push notifications for new footage, tasks and mentions.', '',
    { env: 'PUSHEE_REST_KEY', secret: true, max: 200 }),
  'integrations.pusheeIdentitySecret': string('integrations', 'Pushee identity secret', 'Identity verification secret of the Pushee project. Set it so only this server can link a phone to a user.', '',
    { env: 'PUSHEE_IDENTITY_SECRET', secret: true, max: 200 }),

  'setup.completed': bool('setup', 'Setup completed', 'Set when the first-run setup wizard is finished.', false, { hidden: true }),
  'setup.step': oneOf('setup', 'Setup step', 'Where the setup wizard continues.', ['workspace', 'storage', 'email', 'team', 'done'], 'workspace', { hidden: true }),
} as const satisfies Record<string, Def>;

export type Key = keyof typeof REGISTRY;
type Widen<T> = T extends boolean ? boolean : T extends number ? number : T extends string ? T : T extends readonly (infer U)[] ? U[] : never;
export type Value<K extends Key> = Widen<(typeof REGISTRY)[K]['default']>;
export const KEYS = Object.keys(REGISTRY) as Key[];
export const def = (k: Key): Def => REGISTRY[k];
export const isKey = (k: string): k is Key => Object.hasOwn(REGISTRY, k);

/** Checks a value from the API; returns the normalized value or an error message. */
export function validate(d: Def, v: unknown): { value: unknown } | { error: string } {
  switch (d.type) {
    case 'string': {
      if (typeof v !== 'string') return { error: 'Must be text' };
      const s = d.multiline ? v.trim() : v.trim().replace(/\s+/g, ' ');
      if (s.length > d.max) return { error: `At most ${d.max} characters` };
      if (s && d.pattern && !d.pattern.test(s)) return { error: `Must be ${d.patternHint ?? 'valid'}` };
      return { value: d.pattern === URL_RE ? s.replace(/\/+$/, '') : s };
    }
    case 'number': {
      const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
      if (typeof n !== 'number' || !Number.isFinite(n)) return { error: 'Must be a number' };
      if (d.integer && !Number.isInteger(n)) return { error: 'Must be a whole number' };
      if (n < d.min || n > d.max) return { error: `Must be between ${d.min} and ${d.max}` };
      return { value: n };
    }
    case 'boolean': return typeof v === 'boolean' ? { value: v } : { error: 'Must be true or false' };
    case 'enum': return typeof v === 'string' && d.options.includes(v) ? { value: v } : { error: `Must be one of ${d.options.map((o) => d.labels?.[o] ?? o).join(', ')}` };
    case 'list': {
      if (!Array.isArray(v) || v.some((x) => typeof x !== 'string' || !d.options.includes(x))) return { error: `Must be a list of ${d.options.map((o) => d.labels?.[o] ?? o).join(', ')}` };
      return { value: [...new Set(v)] };
    }
  }
}

/** Parses an env var for a setting; undefined when unset or empty. Invalid values fail loudly at start. */
export function fromEnv(k: Key, env: NodeJS.ProcessEnv = process.env): unknown {
  const d = def(k);
  const raw = d.env ? env[d.env] : undefined;
  if (raw === undefined || raw === '') return undefined;
  const parsed = d.type === 'number' ? Number(raw) : d.type === 'boolean' ? ['1', 'true', 'yes', 'on'].includes(raw.toLowerCase())
    : d.type === 'list' ? raw.split(',').map((s) => s.trim()).filter(Boolean) : raw;
  const r = validate(d, parsed);
  if ('error' in r) throw new Error(`${d.env}: ${r.error}`);
  return r.value;
}

export type Source = 'default' | 'database' | 'environment';
export type Stored = { value: unknown; updatedAt?: Date; updatedBy?: string | null };

/** Effective value: environment wins over the database, the database over the default. */
export function effective(k: Key, env: Map<Key, unknown>, db: Map<Key, Stored>): { value: unknown; source: Source } {
  if (env.has(k)) return { value: env.get(k), source: 'environment' };
  if (db.has(k)) return { value: db.get(k)!.value, source: 'database' };
  return { value: def(k).default, source: 'default' };
}

/** What GET /api/admin/settings shows: grouped, with sources; secrets only as `{ set }`. */
export function describe(env: Map<Key, unknown>, db: Map<Key, Stored>) {
  return GROUPS.filter((g) => g.id !== 'setup').map((g) => ({ ...g, settings: KEYS.filter((k) => def(k).group === g.id && !def(k).hidden).map((k) => {
    const d = def(k), { value, source } = effective(k, env, db), row = source === 'database' ? db.get(k) : undefined;
    const { hidden, pattern, patternHint, ...meta } = d as Def & { pattern?: RegExp; patternHint?: string };
    return { key: k, ...meta, ...(d.secret ? { default: undefined } : {}), hint: patternHint,
      value: d.secret ? { set: value !== '' && value != null } : value, source, locked: source === 'environment', env: d.env ?? null,
      updatedAt: row?.updatedAt?.toISOString() ?? null, updatedBy: row?.updatedBy ?? null };
  }) }));
}
