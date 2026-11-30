# Hangar Server

Self-hosted home for footage from your cameras and drones. Drop card dumps into a folder or upload them:
Hangar checks for duplicates, reads camera and clip metadata, groups clips from every camera into shoots by
time and place, files them into a clean folder tree and makes posters and proxies. Clients sync over a small
JSON API, stream proxies, share links and export DaVinci Resolve timelines (FCPXML).

```
2026/
  2026-11-05 Hamburg/
    DJI Mavic 4 Pro/DJI_0830.MP4 (+ .SRT)
    Sony ILME-FX3/C0014.MP4 (+ M01.XML)
    Apple iPhone 17 Pro/IMG_8018.MOV
```

## Run it

Requirements: Docker. `docker compose` runs two containers: Hangar (Node 26, NestJS 12, ffmpeg, exiftool) and
PostgreSQL 18.

```bash
cp .env.example .env    # set POSTGRES_PASSWORD, your library / ingest / cache folders and public address
docker compose pull && docker compose up -d
```

`POSTGRES_PASSWORD` is required (e.g. `openssl rand -hex 24`); it is set when `./data/postgres` is created.
Hangar applies database migrations on every start and waits for Postgres if it comes up later.

The image is built and tested by GitHub Actions on every push to `main` and published to
`ghcr.io/fwartner/hangar-server` (`latest`, commit tags, and `x.y.z` for releases; amd64 and arm64).
Pin a version with `HANGAR_VERSION=0.3.0` in `.env`.

**Automatic updates:** run `docker compose pull && docker compose up -d` from cron or a systemd timer — the
container is only recreated when a new image was published. (Example: `*/15 * * * * cd /path/to/hangar && docker compose pull -q && docker compose up -d`.)

On first start Hangar creates an admin account. Set `HANGAR_ADMIN_EMAIL` and `HANGAR_ADMIN_PASSWORD` in `.env`, or
leave the password empty: a random one is printed to the log (`docker compose logs hangar`) and saved to
`data/db/initial-admin.txt`, and you set your own at first sign-in. Change email and password any time under
**Account** in the web admin or the apps. Lost it? Start once with `HANGAR_ADMIN_RESET=1`.

Then open `http://<server>:8080/admin`. On a fresh install the admin is walked through a short setup (workspace &
branding, storage checks, email with a test send, first team and project). Everything configurable, from the
public URL and branding to import, share-link defaults, password policy and email (Postmark or SMTP), lives under
**Settings** in the web admin; a value set as an environment variable wins and shows there as locked. Secrets
(Postmark token, SMTP password) are stored encrypted with `HANGAR_SECRET_KEY` or a key generated into
`data/db/secret.key`: keep that file with your backups. The web admin is also where you manage **users, teams,
clients and projects** and assign shoots.

### Organizing work

- **Clients → projects → shoots.** Projects belong to a team, optionally a client, and have a status (planning,
  shooting, editing, review, delivered, archived), dates, a color and tags. New footage lands in the **Inbox**
  until someone assigns its shoot to a project.
- **Teams** hold people as manager (runs projects, clients and members), editor (rates, tags, assigns, shares) or
  viewer (watches only). **Admins** see and manage everything; members only see their teams' work.
- **Deleting footage** (a clip or a whole shoot) is for admins, team managers, and uploaders while their shoot is
  still in the Inbox. Deleted footage goes to the **Trash**, disappears from every app, and can be restored for
  `HANGAR_TRASH_DAYS` (30) days before it is removed for good.

| Folder | What goes there |
|---|---|
| `HANGAR_INGEST` | Copy card dumps here. Files are imported once they stop changing and moved into the library. Sidecars (`.SRT`, `.LRF`, Sony `M01.XML`) travel with their clip. |
| `HANGAR_LIBRARY` | Organized originals: `year/date place/camera/file`. File names are never changed. |
| `HANGAR_CACHE` | Posters and 1080p proxies. Safe to delete. |
| `HANGAR_ARCHIVE` | Optional. Archived originals of finished projects (a NAS share or drive), same folder layout as the library. Proxies, posters and search stay. Empty: archiving is off. |
| `./data/postgres` | The Postgres database. Back this up (`docker compose exec postgres pg_dump -U hangar hangar > hangar.sql`). |
| `./data/db` | Upload staging and `initial-admin.txt`. |

Shoot rules: a new shoot starts after a gap of `HANGAR_SHOOT_GAP_HOURS` (3) or when GPS is more than
`HANGAR_SHOOT_GAP_KM` (5 km) away. Place names come from an offline city list baked into the image;
locations never leave the server.

Scene search: search finds clips by what they show, in your own words ("drone over a harbour at sunset"). A CLIP
model in the image looks at every clip in the background, on the server's CPU (about 0.2 s per frame, a frame every
5 s); nothing leaves the server. Off with `HANGAR_SCENE_SEARCH=0` (or in Settings) on a slow NAS.

Recognised cameras: DJI drones (encoder tag, `.SRT` GPS, `.LRF` reused as proxy, D-Log M / D-Log / HLG from the `djmd` track), iPhone (make, model,
location), Sony (`M01.XML`: model and S-Log/HLG), GoPro, and anything exiftool can read. RAW photos (DNG, ARW, CR2/CR3, NEF, RAF, RW2, ORF) get their poster from the JPEG preview the camera embedded, turned upright.

### Reach it from anywhere (Tailscale)

1. Install Tailscale on the Docker host and your devices, sign in to the same tailnet.
2. `tailscale serve --bg 8080` on the host gives you `https://<host>.<tailnet>.ts.net`.
3. Put that address in `HANGAR_PUBLIC_URL`.
4. For share links outside your tailnet: `tailscale funnel --bg 8080` (makes the server public;
   everything except `/s/<token>` share pages still needs a sign-in).

### Upgrading from PostgreSQL 17 (0.3) to 18 (0.4)

0.4 runs Postgres 18, which stores its data in a new folder (`data/postgres18`). Copy the database over once:

```bash
docker compose exec -T postgres pg_dump -U hangar -d hangar --no-owner > hangar-17.sql   # with the old compose file
docker compose down
# take the new docker-compose.yml, then:
docker compose up -d postgres
docker compose exec -T postgres psql -U hangar -d hangar < hangar-17.sql
docker compose up -d
```

`data/postgres` (the 17 cluster) is left untouched; delete it once everything works.

### Upgrading from 0.2 (SQLite)

0.3 stores everything in Postgres instead of `data/db/hangar.db`. The migration copies all of it (users, device
sign-ins, teams, clients, projects, shoots, clips, shares, Trash, sync position), so the apps stay signed in and
share links keep working. Library, cache and ingest folders are untouched.

```bash
docker compose down                       # stop the old server
cp data/db/hangar.db hangar-backup.db     # keep a copy
# add POSTGRES_PASSWORD to .env, take the new docker-compose.yml, then:
docker compose pull
docker compose up -d postgres
docker compose run --rm --no-deps hangar sh -c \
  'node_modules/.bin/prisma migrate deploy && npm run migrate:sqlite -- /data/hangar.db'
docker compose up -d
```

The migration only runs into an empty database and stops if it finds users there. `hangar.db` is left in place.

## API

See [docs/API.md](docs/API.md): auth with per-device tokens, `/api/sync?since=` + Server-Sent Events,
resumable uploads, Range streaming, share links, and `/api/shoots/:id/fcpxml` for DaVinci Resolve
(stacked by camera, chronological, selects, one timeline per camera).

## Develop

NestJS 11 + Prisma 7 (`prisma/schema.prisma`, migrations in `prisma/migrations`), compiled to `dist/`.

```bash
npm ci
npm test     # build, then unit + end-to-end tests against a throwaway postgres:18-alpine container
             # (needs Docker and ffmpeg; set DATABASE_URL to use an existing Postgres server instead)
export DATABASE_URL=postgresql://postgres:dev@127.0.0.1:5432/hangar
npx prisma migrate deploy && npm run build
HANGAR_DATA=./tmp/data HANGAR_LIBRARY=./tmp/lib HANGAR_CACHE=./tmp/cache HANGAR_INGEST=./tmp/ingest npm start
```

Schema change: edit `prisma/schema.prisma`, then `npx prisma migrate dev --name <change>` and commit the migration.

## Credits

Place names use the GeoNames `cities15000` dataset ([geonames.org](https://www.geonames.org/)), licensed
under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). It is downloaded when the image is built.

## License

MIT — see [LICENSE](LICENSE).
