# Hangar API (v1)

Base URL: the server (`http://host:8080` on the LAN, `https://hangar.<tailnet>.ts.net` remote).
All JSON. Times are ISO 8601 UTC strings. Auth: `Authorization: Bearer <token>` on every `/api/*`
call except `/api/setup`, `/api/login` and `/api/health`.

## Auth

| Method | Path | Body | Returns |
|---|---|---|---|
| GET | `/api/health` | – | `{ ok: true, needsSetup: bool, version }` |
| POST | `/api/setup` | `{ name, email, password, device }` (only while no user exists) | `{ token, user }` |
| POST | `/api/login` | `{ email, password, device }` | `{ token, user }` |
| GET | `/api/me` | – | `{ user, devices: [{ id, name, lastSeen }] }` |
| DELETE | `/api/devices/:id` | – | 204 (revokes that device token) |
| POST | `/api/users` | `{ name, email, password, role: "editor"\|"viewer" }` (owner only) | `{ user }` |

`user = { id, name, email, role: "owner" | "editor" | "viewer" }`. One token per device.

## Sync

| Method | Path | Returns |
|---|---|---|
| GET | `/api/sync?since=<seq>` | `{ seq, shoots: Shoot[], assets: Asset[], deleted: [{ entity: "shoot"\|"asset", id }] }` |
| GET | `/api/events` | Server-Sent Events. Each event: `data: {"seq": 123}` whenever anything changes. |

Clients keep the last `seq`, call `/api/sync?since=seq` on launch and on every event. `since=0` = full copy.
Rows in `shoots`/`assets` are full replacements (upsert by `id`).

```ts
Shoot = {
  id: string, name: string, place: string | null,
  startAt: string, endAt: string,
  cameras: { roll: "A"|"B"|..., make: string, model: string, count: number }[],
  assetCount: number, runtime: number /* seconds */, size: number /* bytes */,
  tags: string[], folder: string /* relative to library */, seq: number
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
| PATCH | `/api/shoots/:id` | `{ name?, tags? }` | Shoot |
| PATCH | `/api/assets/:id` | `{ rating?, rejected?, notes?, tags?, markers? }` | Asset |
| GET | `/api/assets/:id/poster.jpg` | – | JPEG (640 px wide) |
| GET | `/api/assets/:id/proxy.mp4` | – | H.264 1080p MP4, supports `Range` |
| GET | `/api/assets/:id/original` | – | original file, supports `Range`, `Content-Disposition` with file name |
| GET | `/api/status` | – | `{ queue: { waiting, running, done, failed }, storage: { library, cache, free }, recent: Job[] }` |

## Uploads (resumable)

1. `POST /api/uploads` `{ name, size }` → `{ id, offset }`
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
