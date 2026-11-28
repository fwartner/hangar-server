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
| GET | `/api/health` | – | `{ ok: true, needsSetup: false, version }` |
| POST | `/api/login` | `{ email, password, device }` | `{ token, user }` |
| GET | `/api/me` | – | `{ user, teams: [{ id, name, role }], devices: [{ id, name, lastSeen, current }] }` |
| PATCH | `/api/me` | `{ name?, email?, password?, currentPassword }` (current password needed for email/password) | User |
| DELETE | `/api/devices/:id` | – | 204 (signs that device out) |

`User = { id, name, email, role: "admin"|"member", mustChangePassword }`. One token per device. Changing your
password signs out your other devices.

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
| PATCH | `/api/shoots/:id` | `{ name?, tags?, notes?, projectId? }` (editor; moving needs editor in the target team, `null` = Inbox) | Shoot |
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

## Uploads (resumable)

1. `POST /api/uploads` `{ name, size, modifiedAt? }` → `{ id, offset }` (`modifiedAt`: the file's modification date, used as capture date when the file has none inside)
2. `PATCH /api/uploads/:id` with header `Upload-Offset: <n>` and the raw bytes from `n` on → `204`, header `Upload-Offset`.
   Send the whole remainder in one request (works with background `URLSession` upload tasks) or in chunks.
3. `HEAD /api/uploads/:id` → header `Upload-Offset` (resume point after a lost connection).
4. When `offset == size` the file is queued for import; it shows up through sync.

Files dropped into the server's `/ingest` folder are imported the same way.

## Shares

| Method | Path | Body | Returns |
|---|---|---|---|
| POST | `/api/shares` | `{ shootId, minRating?: 0..5, expiresDays?: number\|null, password?: string, download: "none"\|"proxy"\|"original" }` | Share `{ token, url, shootId, minRating, expiresAt, hasPassword, download, created }` |
| GET | `/api/shares` | – | Share[] |
| DELETE | `/api/shares/:token` | – | 204 |
| GET | `/s/:token` | public, no auth (password form if set) | HTML page |

## DaVinci Resolve

| Method | Path | Query | Returns |
|---|---|---|---|
| GET | `/api/shoots/:id/manifest` | `minRating`, `media=original\|proxy` | `[{ assetId, relPath, fileName, size, sha256, url }]` (what to download, in the server's folder layout; `sha256` is null for proxies) |
| GET | `/api/shoots/:id/fcpxml` | `preset=stacked\|chronological\|selects\|percamera`, `minRating`, `media`, `root=<absolute local folder the files were downloaded to>` | FCPXML 1.10 document Resolve can import |

Presets: `stacked` = one video track per camera roll, all synced by capture time; `chronological` = every clip on one
track in capture order; `selects` = rated clips only, best first; `percamera` = one timeline per camera.
Markers come from asset markers and notes; clip names keep the original file name.
