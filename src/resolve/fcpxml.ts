import { pathToFileURL } from 'node:url';
import { join } from 'node:path';

export type ClipIn = {
  id: string; fileName: string; path: string /* relative to root */; capturedAt: string; duration: number | null;
  width: number; height: number; fps: number | null; roll: string; camera: string; rating: number; rejected: boolean;
  markers: { t: number; label: string }[]; notes: string; kind: string;
  /** Selected range in seconds (I and O in the apps); the export uses only that part. */
  inPoint?: number | null; outPoint?: number | null;
};
export type Preset = 'stacked' | 'chronological' | 'selects' | 'percamera';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Frame duration as a rational: 29.97 → 1001/30000, 25 → 1/25. */
export function frameDuration(fps: number): [number, number] {
  const ntsc = Math.round(fps * 1.001);
  if (Math.abs(fps - ntsc / 1.001) < 0.01 && Math.abs(fps - Math.round(fps)) > 0.01) return [1001, ntsc * 1000];
  return [1, Math.round(fps) || 25];
}

const mode = <T>(xs: T[]) => {
  const c = new Map<T, number>();
  xs.forEach((x) => c.set(x, (c.get(x) ?? 0) + 1));
  return [...c.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
};

/** FCPXML 1.10 for DaVinci Resolve (File → Import → Timeline) or MediaPool.ImportTimelineFromFile. */
export function buildFcpxml(opts: { name: string; root: string; clips: ClipIn[]; preset: Preset; minRating: number }) {
  const clips = opts.clips.filter((c) => c.kind === 'video' && !c.rejected && c.rating >= opts.minRating && (c.duration ?? 0) > 0)
    .sort((a, b) => a.capturedAt.localeCompare(b.capturedAt));
  const fps = mode(clips.map((c) => c.fps).filter((f): f is number => !!f)) ?? 25;
  const [fn, fd] = frameDuration(fps);
  const landscape = clips.map((c) => (c.width >= c.height ? [c.width, c.height] : [c.height, c.width]));
  const [w, h] = (mode(landscape.map((x) => x.join('x'))) ?? '3840x2160').split('x').map(Number);
  const frames = (sec: number) => Math.max(0, Math.round((sec * fd) / fn));
  const t = (sec: number) => (frames(sec) ? `${frames(sec) * fn}/${fd}s` : '0s');

  const assets = clips.map((c, i) => `    <asset id="a${i + 1}" name="${esc(c.fileName)}" start="0s" duration="${t(c.duration!)}" hasVideo="1" hasAudio="1" format="r1">
      <media-rep kind="original-media" src="${esc(pathToFileURL(join(opts.root, c.path)).href)}"/>
    </asset>`);
  const ref = (c: ClipIn) => `a${clips.indexOf(c) + 1}`;
  const cin = (c: ClipIn) => Math.min(Math.max(0, c.inPoint ?? 0), c.duration!);
  const clen = (c: ClipIn) => Math.max(Math.min(c.duration!, c.outPoint ?? c.duration!) - cin(c), 1 / fps);
  const markers = (c: ClipIn) => [...c.markers.map((m) => ({ t: m.t, label: m.label })),
    ...(c.rating ? [{ t: 0, label: `${'★'.repeat(c.rating)}${c.notes ? ` ${c.notes}` : ''}` }] : c.notes ? [{ t: 0, label: c.notes }] : [])]
    .map((m) => `<marker start="${t(m.t)}" duration="${fn}/${fd}s" value="${esc(m.label)}"/>`).join('');
  const clipEl = (c: ClipIn, offset: number, lane?: number) =>
    `<asset-clip ref="${ref(c)}" name="${esc(c.fileName)}"${lane ? ` lane="${lane}"` : ''} offset="${t(offset)}" start="${t(cin(c))}" duration="${t(clen(c))}">${markers(c)}</asset-clip>`;

  const sequential = (list: ClipIn[]) => {
    let at = 0;
    const body = list.map((c) => { const el = clipEl(c, at); at += frames(clen(c)) * fn / fd; return el; });
    return { body: body.join('\n          '), dur: at };
  };
  const project = (name: string, spine: { body: string; dur: number }) => `      <project name="${esc(name)}">
        <sequence format="r1" duration="${t(spine.dur || 1)}" tcStart="0s" tcFormat="NDF">
          <spine>
          ${spine.body}
          </spine>
        </sequence>
      </project>`;

  let projects: string[];
  if (opts.preset === 'chronological') projects = [project(opts.name, sequential(clips))];
  else if (opts.preset === 'selects') {
    const rated = clips.filter((c) => c.rating > 0).sort((a, b) => b.rating - a.rating || a.capturedAt.localeCompare(b.capturedAt));
    projects = [project(`${opts.name} – Selects`, sequential(rated))];
  } else if (opts.preset === 'percamera') {
    const rolls = [...new Set(clips.map((c) => c.roll))].sort();
    projects = rolls.map((r) => {
      const of = clips.filter((c) => c.roll === r);
      return project(`${opts.name} – ${r} ${of[0].camera}`, sequential(of));
    });
  } else {
    // stacked: real-time layout, one lane per camera roll above an empty gap on V1.
    const t0 = clips.length ? Date.parse(clips[0].capturedAt) : 0;
    const rolls = [...new Set(clips.map((c) => c.roll))].sort();
    const end = Math.max(1, ...clips.map((c) => (Date.parse(c.capturedAt) - t0) / 1000 + cin(c) + clen(c)));
    const lanes = clips.map((c) => clipEl(c, (Date.parse(c.capturedAt) - t0) / 1000 + cin(c), rolls.indexOf(c.roll) + 1)).join('\n            ');
    projects = [project(opts.name, { body: `<gap name="Gap" offset="0s" start="0s" duration="${t(end)}">\n            ${lanes}\n          </gap>`, dur: end })];
  }

  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE fcpxml>
<fcpxml version="1.10">
  <resources>
    <format id="r1" name="FFVideoFormat${h}p${Math.round(fps)}" frameDuration="${fn}/${fd}s" width="${w}" height="${h}"/>
${assets.join('\n')}
  </resources>
  <library>
    <event name="${esc(opts.name)}">
${projects.join('\n')}
    </event>
  </library>
</fcpxml>
`;
}
