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

Requirements: Docker. Everything runs in one container (Node 24, SQLite, ffmpeg, exiftool), no npm dependencies.

```bash
cp .env.example .env    # set your library / ingest / cache folders and public address
docker compose up -d
```

Open `http://<server>:8080/setup` once to create the owner account.

| Folder | What goes there |
|---|---|
| `HANGAR_INGEST` | Copy card dumps here. Files are imported once they stop changing and moved into the library. Sidecars (`.SRT`, `.LRF`, Sony `M01.XML`) travel with their clip. |
| `HANGAR_LIBRARY` | Organized originals: `year/date place/camera/file`. File names are never changed. |
| `HANGAR_CACHE` | Posters and 1080p proxies. Safe to delete. |
| `./data/db` | The database. Back this up. |

Shoot rules: a new shoot starts after a gap of `HANGAR_SHOOT_GAP_HOURS` (3) or when GPS is more than
`HANGAR_SHOOT_GAP_KM` (5 km) away. Place names come from an offline city list baked into the image;
locations never leave the server.

Recognised cameras: DJI drones (encoder tag, `.SRT` GPS, `.LRF` reused as proxy), iPhone (make, model,
location), Sony (`M01.XML`: model and S-Log/HLG), GoPro, and anything exiftool can read.

### Reach it from anywhere (Tailscale)

1. Install Tailscale on the Docker host and your devices, sign in to the same tailnet.
2. `tailscale serve --bg 8080` on the host gives you `https://<host>.<tailnet>.ts.net`.
3. Put that address in `HANGAR_PUBLIC_URL`.
4. For share links outside your tailnet: `tailscale funnel --bg 8080` (makes the server public;
   everything except `/s/<token>` share pages still needs a sign-in).

## API

See [docs/API.md](docs/API.md): auth with per-device tokens, `/api/sync?since=` + Server-Sent Events,
resumable uploads, Range streaming, share links, and `/api/shoots/:id/fcpxml` for DaVinci Resolve
(stacked by camera, chronological, selects, one timeline per camera).

## Develop

```bash
npm test     # unit + end-to-end tests (needs ffmpeg on PATH)
HANGAR_DATA=./tmp/data HANGAR_LIBRARY=./tmp/lib HANGAR_CACHE=./tmp/cache HANGAR_INGEST=./tmp/ingest npm start
```

## Credits

Place names use the GeoNames `cities15000` dataset ([geonames.org](https://www.geonames.org/)), licensed
under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). It is downloaded when the image is built.

## License

MIT — see [LICENSE](LICENSE).
