import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile, stat } from 'node:fs/promises';
import { extname, basename } from 'node:path';

const run = promisify(execFile);

export const VIDEO_EXT = new Set(['.mp4', '.mov', '.mxf', '.mts', '.m4v', '.avi', '.insv', '.360']);
export const PHOTO_EXT = new Set(['.jpg', '.jpeg', '.heic', '.dng', '.arw', '.cr3', '.nef', '.raf', '.png', '.tif', '.tiff']);
/** Files that ride along with a clip of the same name instead of being imported on their own. */
export const SIDECAR_EXT = new Set(['.srt', '.lrf', '.xml', '.thm', '.wav', '.lrv']);

export type Meta = {
  kind: 'video' | 'photo'; make: string; model: string; capturedAt: string;
  duration: number | null; width: number; height: number; fps: number | null; codec: string;
  bitDepth: number | null; colorProfile: string | null; gps: { lat: number; lon: number } | null;
};

type Probe = { streams?: any[]; format?: { duration?: string; tags?: Record<string, string> } };

/** Turn ffprobe JSON (+ optional exiftool JSON and sidecar text) into our metadata. Pure: unit-tested. */
export function parseMeta(probe: Probe, opts: { fileName: string; mtime: Date; exif?: Record<string, any>; sonyXml?: string; srt?: string }): Meta {
  const ext = extname(opts.fileName).toLowerCase();
  const kind = PHOTO_EXT.has(ext) ? 'photo' : 'video';
  const v = (probe.streams ?? []).find((s) => s.codec_type === 'video' && s.disposition?.attached_pic !== 1) ?? {};
  const tags = lower({ ...(probe.format?.tags ?? {}), ...(v.tags ?? {}) });
  const exif = opts.exif ?? {};

  let make = tags['com.apple.quicktime.make'] ?? tags['make'] ?? exif.Make ?? '';
  let model = tags['com.apple.quicktime.model'] ?? tags['model'] ?? exif.Model ?? '';
  const encoder = tags['encoder'] ?? '';
  if (!make && /^DJI\b/i.test(encoder)) { make = 'DJI'; model = djiModel(encoder); }
  if (!make && /^DJI_/i.test(opts.fileName)) make = 'DJI';
  if (!make && (tags['firmware']?.startsWith('H') || /gopro/i.test(tags['handler_name'] ?? ''))) { make = 'GoPro'; model = model || 'GoPro'; }
  const sony = opts.sonyXml ? parseSonyXml(opts.sonyXml) : null;
  if (sony) { make = sony.make; model = sony.model; }
  if (/^SONY$/i.test(make)) make = 'Sony';
  if (make === 'DJI' && !model) model = 'Drone';

  const captured = tags['com.apple.quicktime.creationdate'] ?? exifDate(exif.DateTimeOriginal ?? exif.CreateDate) ?? tags['creation_time'];
  const capturedAt = validDate(captured) ?? opts.mtime.toISOString();

  const rotated = Math.abs(rotation(v)) % 180 === 90;
  const w = Number(v.width ?? exif.ImageWidth ?? 0), h = Number(v.height ?? exif.ImageHeight ?? 0);
  const fps = kind === 'video' ? frameRate(v.r_frame_rate ?? v.avg_frame_rate) : null;
  const bits = Number(v.bits_per_raw_sample) || (/10le|10be|p010/.test(v.pix_fmt ?? '') ? 10 : /12le/.test(v.pix_fmt ?? '') ? 12 : null);

  return {
    kind, make: make || 'Unknown', model: model || 'Camera', capturedAt,
    duration: kind === 'video' ? round(Number(probe.format?.duration ?? v.duration) || 0, 3) : null,
    width: rotated ? h : w, height: rotated ? w : h, fps, codec: (v.codec_name ?? ext.slice(1)).toUpperCase(),
    bitDepth: kind === 'video' ? bits : null,
    colorProfile: sony?.gamma ?? colorFrom(v.color_transfer, bits),
    gps: iso6709(tags['com.apple.quicktime.location.iso6709'] ?? tags['location']) ?? exifGps(exif) ?? srtGps(opts.srt),
  };
}

function lower(o: Record<string, string>) {
  return Object.fromEntries(Object.entries(o).map(([k, v]) => [k.toLowerCase(), v]));
}

/** "DJI Mavic4 Pro L3B" → "Mavic 4 Pro" */
export function djiModel(encoder: string) {
  const words = encoder.replace(/^DJI\s*/i, '').split(/\s+/).filter(Boolean);
  if (words.length > 1 && /^[A-Z0-9]{2,4}$/.test(words.at(-1)!) && /\d/.test(words.at(-1)!)) words.pop();
  return words.join(' ').replace(/([a-z])(\d)/gi, '$1 $2');
}

export function parseSonyXml(xml: string) {
  const dev = xml.match(/<Device[^>]*manufacturer="([^"]+)"[^>]*modelName="([^"]+)"/);
  if (!dev) return null;
  const gamma = xml.match(/name="CaptureGammaEquation"\s+value="([^"]+)"/)?.[1] ?? '';
  const map: Record<string, string> = { 's-log3-cine': 'S-Log3', 's-log3': 'S-Log3', 's-log2': 'S-Log2', 'hlg': 'HLG', 'rec709': 'Rec.709', 's-cinetone': 'S-Cinetone' };
  return { make: dev[1] === 'Sony' ? 'Sony' : dev[1], model: dev[2], gamma: map[gamma.toLowerCase()] ?? (gamma || null) };
}

function colorFrom(transfer?: string, bits?: number | null) {
  if (transfer === 'arib-std-b67') return 'HLG';
  if (transfer === 'smpte2084') return 'HDR10';
  if (transfer === 'bt709' || transfer === 'bt470bg') return 'Rec.709';
  return null; // ponytail: DJI D-Log M lives in a binary metadata track; decode it only if people ask.
}

function rotation(v: any): number {
  const r = (v.side_data_list ?? []).find((s: any) => s.rotation !== undefined)?.rotation ?? v.tags?.rotate;
  return Number(r) || 0;
}

export function frameRate(r?: string) {
  if (!r || r === '0/0') return null;
  const [n, d] = r.split('/').map(Number);
  return d ? round(n / d, 3) : n;
}

const round = (n: number, p: number) => Math.round(n * 10 ** p) / 10 ** p;

function validDate(s?: string) {
  if (!s) return null;
  const d = new Date(s);
  return isNaN(+d) || d.getFullYear() < 1995 ? null : d.toISOString();
}

function exifDate(s?: string) {
  const m = s?.match(/^(\d{4}):(\d\d):(\d\d) (\d\d:\d\d:\d\d)(.*)$/);
  return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}${m[5] || ''}` : undefined;
}

export function iso6709(s?: string) {
  const m = s?.match(/^([+-]\d+(?:\.\d+)?)([+-]\d+(?:\.\d+)?)/);
  return m ? { lat: Number(m[1]), lon: Number(m[2]) } : null;
}

function exifGps(e: Record<string, any>) {
  const lat = Number(e.GPSLatitude), lon = Number(e.GPSLongitude);
  return Number.isFinite(lat) && Number.isFinite(lon) && (lat || lon) ? { lat, lon } : null;
}

export function srtGps(srt?: string) {
  if (!srt) return null;
  const lat = srt.match(/latitude\s*:\s*([-\d.]+)/i)?.[1], lon = srt.match(/longitude\s*:\s*([-\d.]+)/i)?.[1];
  const g = lat && lon ? { lat: Number(lat), lon: Number(lon) } : null;
  return g && (g.lat || g.lon) ? g : null;
}

let hasExiftool: boolean | undefined;

/** Run ffprobe (+ exiftool when installed) on a file and its sidecars. */
export async function probeFile(path: string, sidecars: string[]): Promise<Meta> {
  const { stdout } = await run('ffprobe', ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', path], { maxBuffer: 1 << 24 });
  if (hasExiftool === undefined) hasExiftool = await run('exiftool', ['-ver']).then(() => true, () => false);
  const exif = hasExiftool
    ? await run('exiftool', ['-json', '-n', '-Make', '-Model', '-DateTimeOriginal', '-CreateDate', '-GPSLatitude', '-GPSLongitude', '-ImageWidth', '-ImageHeight', path])
      .then((r) => JSON.parse(r.stdout)[0], () => undefined)
    : undefined;
  const find = (re: RegExp) => sidecars.find((s) => re.test(basename(s)));
  const sonyXml = find(/M01\.XML$/i), srt = find(/\.SRT$/i);
  return parseMeta(JSON.parse(stdout), {
    fileName: basename(path), mtime: (await stat(path)).mtime, exif,
    sonyXml: sonyXml && await readFile(sonyXml, 'utf8'), srt: srt && (await readFile(srt, 'utf8')).slice(0, 4000),
  });
}
