# Hangar API (v2)

Base URL: the server, e.g. `https://hangar.example.com`. All JSON. Times are ISO 8601 UTC strings.
Auth: `Authorization: Bearer <token>` on every `/api/*` call except `/api/login` and `/api/health`.
Web admin for all of this: `/admin`.

## Accounts and roles

- **Admin** (`role: "admin"`): sees and manages everything — users, teams, clients, projects, all shoots.
- **Member** (`role: "member"`): works inside teams. Per team a member is a `manager` (runs the team's projects,
  clients and members), `editor` (rates, tags, notes, assigns shoots, shares) or `viewer` (watches only).
- New footage lands in the **Inbox** (shoot without a project). Members see their teams' projects plus Inbox
  shoots they uploaded themselves; admins see the whole Inbox.
- The first start creates an admin from `HANGAR_ADMIN_EMAIL` / `HANGAR_ADMIN_PASSWORD`. Without a password a
  random one is written to the log and `<data>/initial-admin.txt` and must be changed at first sign-in
  (`user.mustChangePassword`). Start once with `HANGAR_ADMIN_RESET=1` to reset it.

| Method | Path | Body | Returns |
|---|---|---|---|
| GET | `/api/health` | – | `{ ok: true, needsSetup, version, name }` (`needsSetup`: first-run setup wizard not finished; `name`: workspace name) |
| POST | `/api/login` | `{ email, password, device }` | `{ token, user }` |
| GET | `/api/me` | – | `{ user, teams: [{ id, name, role }], devices: [{ id, name, lastSeen, current }] }` |
| PATCH | `/api/me` | `{ name?, email?, password?, currentPassword }` (current password needed for email/password) | User |
| DELETE | `/api/devices/:id` | – | 204 (signs that device out) |

`User = { id, name, email, role: "admin"|"member", mustChangePassword }`. One token per device. Changing your
password signs out your other devices. Passwords need `security.passwordMinLength` characters (default 10); with
`security.sessionDays` set, tokens unused for that long stop working (401).

## Settings and first-run setup

Everything an admin can change lives in one registry (`src/settings/registry.ts`). Each setting has a `key`,
`group`, `type` (`string|number|boolean|enum|list`), `default`, validation, `secret`, an optional env var and a
description. **Environment wins:** if the setting's env var is set (non-empty) it is used and the setting is
read-only (`locked: true`, `source: "environment"`). Otherwise a value saved by an admin (`source: "database"`), else
the default. Secrets are stored AES-256-GCM encrypted (key from `HANGAR_SECRET_KEY`, else generated into
`<data>/secret.key`, mode 0600) and the API only ever returns `{ set: true|false }` for them.

| Method | Path | Body | Who | Returns |
|---|---|---|---|---|
| GET | `/api/admin/settings` | – | admin | `{ groups: [{ id, label, settings: Setting[] }] }` |
| PATCH | `/api/admin/settings` | `{ "<key>": value, … }`; `null` resets to the default, `""` clears a secret | admin | same as GET; 400 `{ error, errors: { "<key>": message } }` and nothing saved if any key is invalid, unknown or locked |
| POST | `/api/admin/settings/email/test` | – | admin | `{ ok, to, provider }` (test mail to you); 400 if email is not configured, 502 with the provider's error |
| GET | `/api/workspace` | – | signed in | `{ name, logo, accentColor, publicUrl, ingest: { webdav, smb }, uploads: { maxFileBytes }, passwordMinLength, shares: { expiryDays, requirePassword, allowDownloads }, mcp }` |
| GET | `/api/setup` | – | admin | `{ needsSetup, step, steps, checks: { library, cache, ingest: { path, ok, free \| error }, database: { ok, version \| error } } }` |
| POST | `/api/setup` | `{ step: "workspace"\|"storage"\|"email"\|"team"\|"done" }` or `{ completed: true }` | admin | same as GET; `completed` makes `needsSetup` false |

`Setting = { key, group, type, label, description, default, value, source: "default"|"database"|"environment", locked,
env, secret?, options?, min?, max?, multiline?, hint?, updatedAt, updatedBy }`. A successful PATCH emits
`settings.changed` `{ keys, userId }`; changes apply at once (no restart).

| Group | Keys (env var) |
|---|---|
| workspace | `workspace.name`, `workspace.publicUrl` (`HANGAR_PUBLIC_URL`), `workspace.logo` (https or data:image URL), `workspace.accentColor`, `workspace.emailLanguage` (`en`\|`de`), `workspace.businessAddress` |
| storage | `storage.freePath` (`HANGAR_FREE_PATH`, empty = library), `storage.trashDays` (`HANGAR_TRASH_DAYS`) |
| import | `import.shootGapHours` (`HANGAR_SHOOT_GAP_HOURS`), `import.shootGapKm` (`HANGAR_SHOOT_GAP_KM`), `import.proxyHeight` (`HANGAR_PROXY_HEIGHT`), `import.concurrency` (`HANGAR_IMPORT_CONCURRENCY`), `import.ingestSettleSeconds` (`HANGAR_INGEST_SETTLE`), `import.sceneSearch` (`HANGAR_SCENE_SEARCH`), `import.webdavAddress`, `import.smbAddress` (display only) |
| uploads | `uploads.maxFileGb` (0 = no limit; bigger uploads get 413) |
| shares | `shares.expiryDays` (default when `expiresDays` is not sent), `shares.requirePassword`, `shares.allowDownloads` (off: every link is view-only), `shares.watermark` |
| security | `security.sessionDays`, `security.passwordMinLength` |
| team | `team.invitesEnabled` (invitation email on `POST /api/users`), `team.defaultRole` (when `role` is not sent) |
| email | `email.provider` (`none`\|`postmark`\|`smtp`, `HANGAR_EMAIL_PROVIDER`), `email.postmarkToken` (secret, `HANGAR_POSTMARK_TOKEN`), `email.smtpHost`, `email.smtpPort`, `email.smtpUser`, `email.smtpPassword` (secret) (`HANGAR_SMTP_*`), `email.fromAddress` (`HANGAR_EMAIL_FROM`), `email.senderName`, `email.notifications` (`share.created`, `trash.deleted`, `import.failed`) |
| integrations | `integrations.mcpEnabled` (`HANGAR_MCP`), `integrations.pusheeRestKey` (secret, `PUSHEE_REST_KEY`), `integrations.pusheeIdentitySecret` (secret, `PUSHEE_IDENTITY_SECRET`) |

The setup wizard's own state (`setup.completed`, `setup.step`) is changed only through `/api/setup`. Installs that
already had users when they upgraded start with the wizard completed.

## Organization

| Method | Path | Body | Who | Returns |
|---|---|---|---|---|
| GET | `/api/users` | – | admin: everyone with teams; member: people in their teams | User[] |
| POST | `/api/users` | `{ name, email, password, role?, mustChangePassword? = true }` | admin | User |
| PATCH | `/api/users/:id` | `{ name?, email?, role?, active?, password? }` | admin | User |
| DELETE | `/api/users/:id` | – | admin (not yourself, not the last admin) | 204 |
| GET / POST | `/api/teams` | `{ name, color? }` | create: admin | Team[] / Team |
| PATCH / DELETE | `/api/teams/:id` | `{ name?, color? }` | rename: manager; delete (no projects left): admin | Team / 204 |
| PUT | `/api/teams/:id/members/:userId` | `{ role: "manager"\|"editor"\|"viewer" }` | manager | Team |
| DELETE | `/api/teams/:id/members/:userId` | – | manager | Team |
| GET / POST | `/api/clients` | `{ name, contact?, email?, phone?, notes?, teamId? }` (no team = all teams, admin only) | manager | Client[] / Client |
| PATCH / DELETE | `/api/clients/:id` | same fields | manager | Client / 204 |
| GET / POST | `/api/projects` | `{ name, teamId, clientId?, status?, startsOn?, dueOn?, description?, color?, tags? }` | manager | Project[] / Project |
| PATCH / DELETE | `/api/projects/:id` | same fields; delete puts its shoots back in the Inbox | manager | Project / 204 |

```ts
Team = { id, name, color: string | null, members: { userId, name, email, role }[], seq }
Client = { id, name, contact, email, phone, notes, teamId: string | null, seq }
Project = { id, name, clientId: string | null, teamId, status: "planning"|"shooting"|"editing"|"review"|"delivered"|"archived",
  startsOn: "YYYY-MM-DD" | null, dueOn: "YYYY-MM-DD" | null, description, color: string | null, tags: string[],
  shootCount, clipCount, size, seq }
```

## Sync

| Method | Path | Returns |
|---|---|---|
| GET | `/api/sync?since=<seq>` | `{ seq, full, teams, projects, clients, shoots, assets, deleted: [{ entity, id }] }` |
| GET | `/api/events` | Server-Sent Events. Each event: `data: {"seq": 123}` whenever anything changes. |

Clients keep the last `seq`, call `/api/sync?since=seq` on launch and on every event. `since=0` = full copy.
Rows are full replacements (upsert by `id`); `deleted` entities are `shoot`, `asset`, `team`, `client`, `project`.
Only what the signed-in user may see is returned. **`full: true`** means access changed (team membership, a shoot
moved to another project, …): the response is a complete copy and the client must replace its local cache.

```ts
Shoot = {
  id: string, name: string, place: string | null,
  startAt: string, endAt: string,
  cameras: { roll: "A"|"B"|..., make: string, model: string, count: number }[],
  assetCount: number, runtime: number /* seconds */, size: number /* bytes */,
  tags: string[], folder: string /* relative to library */,
  projectId: string | null /* null = Inbox */, notes: string, createdBy: string | null, seq: number
}
Asset = {
  id: string, shootId: string, kind: "video" | "photo",
  fileName: string, relPath: string, size: number, sha256: string,
  camera: { make: string, model: string, roll: string },
  capturedAt: string, duration: number | null, width: number, height: number,
  fps: number | null, codec: string, bitDepth: number | null,
  colorProfile: string | null /* "S-Log3", "HLG", "D-Log M", "Rec.709", ... */,
  gps: { lat: number, lon: number } | null,
  rating: 0..5, rejected: boolean, notes: string, tags: string[],
  markers: { t: number /* seconds */, label: string }[],
  hasProxy: boolean, hasPoster: boolean, seq: number
}
```

## Library

| Method | Path | Body / Query | Returns |
|---|---|---|---|
| PATCH | `/api/shoots/:id` | `{ name?, tags?, notes?, projectId? }` (editor; moving needs editor in the target team, `null` = Inbox) | Shoot. A new name moves the shoot's files and sidecars (library and archive) into `YYYY/YYYY-MM-DD <name>/`; taken file names get `_2`; clips carry the new `relPath` through sync |
| POST | `/api/shoots/:id/merge` | `{ from: [shootId] }` (editor here, delete rights on the others; same project only, else `409`) | Shoot. Clips move in, the others are deleted (tombstones) with their share links; files stay where they are until the shoot is renamed |
| POST | `/api/shoots/:id/split` | `{ assetIds, name? }` (editor; at least one clip stays) | `201` new Shoot in the same project and folder; time ranges of both refit |
| PATCH | `/api/assets/:id` | `{ rating?, rejected?, notes?, tags?, markers? }` | Asset |
| GET | `/api/assets/:id/poster.jpg` | – | JPEG (640 px wide) |
| GET | `/api/assets/:id/proxy.mp4` | – | H.264 1080p MP4, supports `Range` |
| GET | `/api/assets/:id/original` | – | original file, supports `Range`, `Content-Disposition` with file name |
| GET | `/api/status` | – | `{ queue: { waiting, running, done, failed }, storage: { library, cache, free }, recent: Job[] }` |

## Deleting footage and the Trash

| Method | Path | Who | Returns |
|---|---|---|---|
| DELETE | `/api/assets/:id` | admin; manager of the shoot's team; the uploader while the shoot is in the Inbox | 204 |
| DELETE | `/api/shoots/:id` | same | 204 |
| GET | `/api/trash` | admin: everything; others: what they deleted | `[{ id, kind: "clips"\|"shoot", label, shootId, shootName, clipCount, size, deletedBy, deletedAt, purgeAt }]` |
| POST | `/api/trash/:id/restore` | admin or whoever deleted it | `{ shootId }` |
| DELETE | `/api/trash/:id` | admin (removes the files for good) | 204 |

Deleting moves files to `.trash/` and removes the rows; every app drops them through sync tombstones at once.
After `HANGAR_TRASH_DAYS` (30) days the Trash entry and its files are removed for good. A deleted shoot's
share links come back when it is restored.

## Archive (originals of finished projects)

With `HANGAR_ARCHIVE` set (a NAS share or drive mounted into the container), a project's originals and sidecars move
there and back on request, same relative paths. Proxies, posters, search and review stay; `GET /api/assets/:id/original`
serves an archived original from the archive. Every original is copied, its copy's SHA-256 must match the clip's, and
only then is the old file deleted. Clips carry `archived: true` (sync). Archived clips cannot go to the Trash (`409`).

| | |
| --- | --- |
| `GET /api/projects/:id/archive` | Project managers: `{ enabled, archived, inLibrary, job: { action, state: running\|done\|failed, done, total, error } \| null }` |
| `POST /api/projects/:id/archive` `{ action: "archive" \| "restore" }` | Starts moving (`202 { job }`); `409` when no archive is set up or a move is running. Starting again after a failure or a restart continues with the clips left |

## Uploads (resumable)

1. `POST /api/uploads` `{ name, size, modifiedAt? }` → `{ id, offset }` (`modifiedAt`: the file's modification date, used as capture date when the file has none inside)
2. `PATCH /api/uploads/:id` with header `Upload-Offset: <n>` and the raw bytes from `n` on → `204`, header `Upload-Offset`.
   Send the whole remainder in one request (works with background `URLSession` upload tasks) or in chunks.
3. `HEAD /api/uploads/:id` → header `Upload-Offset` (resume point after a lost connection).
4. When `offset == size` the file is queued for import; it shows up through sync.
   Optional end-to-end check: send `Upload-Sha256: <hex>` (the whole file's SHA-256) with the PATCH that completes the file.
   A match answers with the same `Upload-Sha256` header; a mismatch answers `422`, discards the upload, and the client starts over.

Files dropped into the server's `/ingest` folder are imported the same way.

## Shares

| Method | Path | Body | Returns |
|---|---|---|---|
| POST | `/api/shares` | `{ shootId, minRating?: 0..5, expiresDays?: number\|null (default `shares.expiryDays`), password?: string (required with `shares.requirePassword`), download: "none"\|"proxy"\|"original" (forced to "none" when `shares.allowDownloads` is off) }` | Share `{ token, url, shootId, minRating, expiresAt, hasPassword, download, created }` |
| GET | `/api/shares` | – | Share[] |
| DELETE | `/api/shares/:token` | – | 204 |
| GET | `/s/:token` | public, no auth (password form if set) | HTML page |

## DaVinci Resolve

| Method | Path | Query | Returns |
|---|---|---|---|
| GET | `/api/shoots/:id/manifest` | `minRating`, `media=original\|proxy` | `[{ assetId, relPath, fileName, size, sha256, url }]` (what to download, in the server's folder layout; `sha256` is null for proxies) |
| GET | `/api/shoots/:id/fcpxml` | `preset=stacked\|chronological\|selects\|percamera`, `minRating`, `media`, `root=<absolute local folder the files were downloaded to>`, `comments=0` | FCPXML 1.10 document Resolve can import. Clip markers, the rating, and (unless `comments=0`) open team comments and client delivery notes at a moment come in as markers ("Mara: tighter here", "Client Anna: …") |

Presets: `stacked` = one video track per camera roll, all synced by capture time; `chronological` = every clip on one
track in capture order; `selects` = rated clips only, best first; `percamera` = one timeline per camera.
Markers come from asset markers and notes; clip names keep the original file name.

## MCP (AI assistants)

`POST /mcp` speaks the Model Context Protocol (Streamable HTTP, stateless, JSON responses). It is off until an admin turns on
**Settings, Integrations, MCP server** (or sets `HANGAR_MCP=1`). Clients sign in with a normal Hangar token
(`Authorization: Bearer <token>`, from `POST /api/login`), and every tool runs with that user's permissions.

| Tool | What it does |
| --- | --- |
| `library_status` | Storage use, clip counts, import queue |
| `list_projects` | Projects the user can see |
| `find_shoots` | Shoots by text (name, place, tags, camera), project (`inbox` for none) and date range |
| `get_shoot` | One shoot with every clip's camera, duration, resolution, fps, codec, rating, tags, markers |
| `rate_clip` | Rating, reject flag, tags or notes of a clip |
| `move_shoot` | File a shoot into a project or back into the Inbox |
| `create_share_link` / `list_share_links` | Client share links |

Example for Claude Code: `claude mcp add --transport http hangar https://hangar.example.com/mcp --header "Authorization: Bearer <token>"`.

## Search

`GET /api/search?q=&projectId=&cameraModel=&from=&to=&rating=&limit=50` → `{ shoots: [Shoot & { matched }], clips: [Asset & { shootName, moments }] }`.
Full-text, prefix matching ("alst" finds "Alster"), over shoot name, place, tags and notes, and clip file name, camera, codec,
tags, notes and comment text. Best match first; only what the user can see. `projectId=inbox` = shoots without a project.

**Scene search**: clips whose picture matches the words ("sunset over the harbour", "a man with glasses") come after
the text matches, closest first, with a `picture` moment at the best frame. The server finds them with CLIP
(`Xenova/clip-vit-base-patch32`, on the server's CPU, shipped in the image): in the background it looks at a frame
every 5 s of each proxy (at most 60 per clip) and at each photo's poster. Setting `import.sceneSearch` turns the
background indexing off; clips indexed before stay searchable.

### Speech and picture index

The apps (the Mac) find what is said and seen in clips and store it here; search then finds clips by it and says where.

| | |
| --- | --- |
| `GET /api/analysis/pending?engine=&limit=20` | Clips with a proxy and no index from `engine`, that the caller may edit, newest first: `{ clips: [{ id, fileName, duration }], left }` |
| `PUT /api/assets/:id/analysis` `{ engine, transcript: [{ t, end, text }], labels: [{ t, end, label }] }` | Editors of the clip. Replaces the index. Times in seconds. |
| `GET /api/assets/:id/analysis` | Anyone who can see the clip: `{ engine, transcript, labels, updatedAt }` (`engine: null` when not indexed) |

Search results' clips carry `moments: [{ t, kind: "speech" | "picture", text }]`: where the search words were said or seen (at most 5).

## Viewing LUTs

Log footage (S-Log3, D-Log M, HLG …) looks flat. Admins upload a 3D `.cube` LUT per colour profile; the apps' players
show clips of that profile through it (a toggle). The profile key is the clips' `colorProfile`, exactly.

| | |
| --- | --- |
| `GET /api/luts` | `[{ profile, name, size, updatedAt }]` (anyone signed in) |
| `GET /api/luts/:profile` | The `.cube` text |
| `PUT /api/luts/:profile?name=FX3-709.cube` | Admins. Body: the `.cube` file as text (up to 12 MB). Checked: 3D, size 2–65, domain 0–1, size³ rows → `{ profile, name, size }`; `400` with the reason otherwise |
| `DELETE /api/luts/:profile` | Admins → `204` |

## Comments

Frame-accurate team comments on clips (clients never see them).

| | |
| --- | --- |
| `GET /api/assets/:id/comments` | Oldest first: `{ id, assetId, parentId, author: { id, name }, body, timecode, mentions, resolved, createdAt, updatedAt }` |
| `POST /api/assets/:id/comments` `{ body, timecode?, parentId? }` | Anyone who can see the clip. `@Name`, `@FirstName` or `@email` mentions people who can see it (activity item, and email when the `comment.mention` notification is on). |
| `PATCH /api/comments/:id` `{ body?, resolved? }` | Body: author only. Resolve: anyone who can edit the shoot. |
| `DELETE /api/comments/:id` | Author or admin; replies go with it. |

Clips in `/api/sync` carry `comments` (count); comment changes bump the clip's seq.

## Activity

- `GET /api/activity?before=&limit=50&projectId=` → `{ items: [{ id, kind, actor, text, link, createdAt, shootId, assetId, projectId }], next }`.
  `text` is a plain sentence ("Mia commented on A001C014: …"), `link` a web route. Only items about shoots and projects the user
  can see; invitations only for admins. Kinds: upload.imported (one line per uploader, shoot and half hour), shoot.moved,
  share.created, trash.deleted, trash.restored, user.invited, comment.created, comment.resolved, project.created, project.status.
- `GET /api/activity/unread` → `{ count }` (others' items since the last `POST /api/activity/seen`).

## Push notifications (iPhone)

Sent through [Pushee](https://pushee.io) when an admin sets `integrations.pusheeRestKey` (the project's REST key, or
`PUSHEE_REST_KEY`). Off otherwise. `PUSHEE_API_URL` (env only) overrides `https://pushee.io/api/v1`.

- `GET /api/me/push` → `{ externalId, identityHash }`, **404** while push is off (the app then never asks for
  notification permission). `externalId` is `hangar:<install>:<userId>`; `<install>` is derived from the server key, so
  several servers can share one Pushee project. `identityHash` is the HMAC-SHA256 of `externalId` with
  `integrations.pusheeIdentitySecret` (`PUSHEE_IDENTITY_SECRET`), `null` without one. Set the secret and turn on
  identity verification in Pushee so only this server can link a phone to a user.
- Pushes, each with `data.shoot_id` when there is a shoot (the app opens it): **new footage** (clips arriving in a shoot,
  one push per shoot after two quiet minutes, to everyone who can see it except the uploader), **a task assigned to
  you**, **a mention in a comment**. Failures are logged and never fail the request.

## Deliveries (client review)

A delivery sends chosen clips of a project to a client at a public link, `/d/<token>`, optionally with a password and
an expiry. Clients watch, leave notes at the exact moment, and approve or ask for changes on the newest version. No account.

Team (editors and up on the project's team):

| | |
| --- | --- |
| `GET /api/deliveries?projectId=` | Deliveries in projects the user can see, with versions and notes |
| `GET /api/deliveries/:id` | `{ id, projectId, title, message, url, hasPassword, download, expiresAt, recipients, status, sentAt, versions: [{ id, number, note, assetIds, decision, decidedBy, decisionNote, decidedAt, notes: [{ assetId, author, fromTeam, body, timecode }] }] }` |
| `POST /api/deliveries` `{ projectId, title, message?, recipients?, password?, expiresDays?, download?, assetIds, note? }` | Clips must come from the project's shoots. Version 1 is created. Status `draft`. |
| `PATCH /api/deliveries/:id` | Title, message, recipients, password (`""` removes), expiresDays, download |
| `POST /api/deliveries/:id/versions` `{ assetIds, note? }` | Next version; clients can only decide on the newest |
| `POST /api/deliveries/:id/send` | Emails the link to the recipients (when email is set up); status `sent` |
| `POST /api/deliveries/:id/notes` `{ versionId, assetId, body, timecode? }` | Team reply, shown on the client page |
| `DELETE /api/deliveries/:id` | The link stops working |

Client (`/d/<token>`, unlock cookie when a password is set): `POST /d/<token>/notes { versionId, assetId, name, body, timecode? }`,
`POST /d/<token>/decision { versionId, decision: approved | changes, name, note? }`, media at `/d/<token>/a/<assetId>/(poster.jpg|proxy.mp4|original)`.
A decision emails the person who created the delivery; notes and decisions show up in the activity feed.

## Board (tasks)

Each project has a board with four columns: `todo`, `doing`, `review`, `done`. Everyone on the project's team sees it;
editors and up change it.

| | |
| --- | --- |
| `GET /api/tasks?projectId=&assignee=me` | `[{ id, projectId, title, notes, status, position, assigneeId, dueOn, shootId, assetId, timecode, createdBy, createdAt, updatedAt }]` |
| `POST /api/tasks` `{ projectId, title, notes?, status?, assigneeId?, dueOn? }` or `{ assetId, title, timecode? }` | A task about a clip takes the clip's project. Assignees must be on the team. New tasks go to the end of their column. |
| `PATCH /api/tasks/:id` | Any field; moving a card sends `{ status, position }` with a position between its new neighbours |
| `DELETE /api/tasks/:id` | |

Assigning someone emails them (notification kind `task.assigned`); created, assigned and finished tasks show up in the activity feed.

## Schedule (shoot days and call sheets)

| | |
| --- | --- |
| `GET /api/schedule?from=YYYY-MM-DD&to=&projectId=` | `[{ id, projectId, date, title, callTime, wrapTime, location, address, notes, crew, gear, shots, sentAt, conflicts }]` |
| `GET /api/schedule/:id` | One shoot day |
| `POST /api/schedule` `{ projectId, date, title, callTime?, wrapTime?, location?, address?, notes?, crew?, gear?, shots? }` | Editors and up. Times as `HH:MM`. `crew: [{ userId?, name, role, call? }]`, `gear: [{ item, who?, packed }]`, `shots: [{ shot, camera?, lens?, time?, notes?, done }]` |
| `PATCH /api/schedule/:id` | Any field; lists are replaced as a whole |
| `POST /api/schedule/:id/send` | Emails the call sheet to crew members with an account; `{ …, sentTo }` |
| `DELETE /api/schedule/:id` | |

`conflicts` lists people and gear booked on another shoot day on the same date (across all projects).
