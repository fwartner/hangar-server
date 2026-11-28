/* Hangar web app, the hands-on layer: skim posters, a multicam day timeline, keyboard review, a Cmd-K palette,
 * drag shoots onto projects and drop files to upload. Loaded after app.js; shares its globals. */
'use strict';
document.head.insertAdjacentHTML('beforeend', `<style>
.frame[data-skim]{cursor:ew-resize}.frame .skim{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;background:#000}
.frame .head{position:absolute;top:0;bottom:0;width:2px;background:var(--amber);pointer-events:none;box-shadow:0 0 0 1px rgba(0,0,0,.4)}
.frame .skimname{position:absolute;left:6px;bottom:6px;padding:1px 6px;border-radius:5px;background:rgba(0,0,0,.66);color:#fff;font-size:11px;max-width:70%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.tl{margin:14px 0 6px;border:1px solid var(--line);border-radius:8px;background:var(--rail);padding:8px 10px 10px;position:relative;user-select:none}
.tl .axis{position:relative;height:16px;margin-left:120px;font-size:10px;color:var(--dim)}.tl .axis span{position:absolute;transform:translateX(-50%)}
.tl .lane{display:flex;align-items:center;height:40px}.tl .lane b{width:120px;flex:none;font-size:12px;font-weight:500;color:var(--body);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding-right:8px}
.tl .track2{position:relative;flex:1;height:32px;border-radius:4px;background:var(--page)}
.tl .blk{position:absolute;top:2px;bottom:2px;min-width:10px;border-radius:3px;background-color:var(--input);background-size:cover;background-position:center;border:0;padding:0;cursor:pointer;opacity:.85}.tl .blk:hover{opacity:1}
.tl .blk.rated{box-shadow:inset 0 -3px 0 var(--amber)}.tl .blk.rej{background:repeating-linear-gradient(45deg,var(--row),var(--row) 3px,var(--fill) 3px,var(--fill) 6px)}
.tl .blk.on{opacity:1;box-shadow:0 0 0 2px var(--amber)}.tl .blk.note::after{content:'';position:absolute;top:-4px;right:-2px;width:6px;height:6px;border-radius:3px;background:var(--text)}
.tl .tip{position:absolute;z-index:3;padding:6px 8px;border-radius:6px;background:var(--surface);border:1px solid var(--input);font-size:12px;pointer-events:none;white-space:nowrap;box-shadow:var(--shadow)}
.keys{display:flex;flex-wrap:wrap;gap:6px 14px;font-size:12px;color:var(--dim);margin:8px 0 0}.keys kbd,.pal kbd{font:inherit;font-size:11px;padding:1px 5px;border-radius:4px;border:1px solid var(--input);color:var(--body)}
.pal{position:fixed;inset:0;z-index:50;background:rgba(0,0,0,.55);display:flex;justify-content:center;align-items:flex-start;padding-top:12vh}
.pal>div{width:min(640px,calc(100vw - 32px));background:var(--surface);border:1px solid var(--input);border-radius:12px;box-shadow:var(--shadow);overflow:hidden}
.pal input{height:52px;border:0;border-bottom:1px solid var(--line);border-radius:0;background:transparent;font-size:16px;padding:0 18px}.pal input:focus{box-shadow:none}
.pal ul{list-style:none;margin:0;padding:6px;max-height:52vh;overflow:auto}.pal li{display:flex;align-items:center;gap:12px;padding:8px 12px;border-radius:8px;cursor:pointer}
.pal li[aria-selected=true]{background:var(--fill)}.pal li img{width:64px;aspect-ratio:16/9;object-fit:cover;border-radius:4px;background:#000;flex:none}
.pal li .k{width:64px;flex:none;font-size:11px;color:var(--dim);text-transform:uppercase;letter-spacing:.04em}.pal li span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.pal li small{color:var(--dim);margin-left:auto;flex:none}
.tray{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:40;display:flex;gap:8px;flex-wrap:wrap;justify-content:center;max-width:calc(100vw - 48px);padding:10px;border-radius:12px;background:var(--surface);border:1px solid var(--input);box-shadow:var(--shadow)}
.tray div{padding:10px 16px;border-radius:8px;border:1px dashed var(--input);font-size:13px;color:var(--body)}.tray div.over{border:1px solid var(--amber);background:var(--amber-soft);color:var(--text)}
.ups{position:fixed;right:20px;bottom:20px;z-index:40;width:320px;padding:12px 14px;border-radius:12px;background:var(--surface);border:1px solid var(--input);box-shadow:var(--shadow);font-size:13px;display:flex;flex-direction:column;gap:8px}
.ups .bar2{height:4px;border-radius:2px;background:var(--row);overflow:hidden}.ups .bar2 i{display:block;height:100%;background:var(--amber)}
.dropall{position:fixed;inset:12px;z-index:45;border:2px dashed var(--amber);border-radius:16px;background:color-mix(in srgb,var(--canvas) 85%,transparent);display:grid;place-items:center;font-size:20px;font-weight:600;pointer-events:none}
</style>`);

const shootClips = (shootId) => data.assets.filter((a) => a.shootId === shootId).sort((a, b) => a.capturedAt.localeCompare(b.capturedAt));
const typing = (e) => /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable;

/* ---------- Skim: move across a poster to see the footage ---------- */
let skim = null;
document.addEventListener('pointerover', (e) => {
  const f = e.target.closest?.('.card .frame, .strip .frame'); if (!f || f === skim?.f || e.pointerType === 'touch') return;
  const link = f.closest('a'), m = /#\/shoots\/([^?]+)(?:\?clip=(.+))?/.exec(link?.getAttribute('href') || ''); if (!m) return;
  const clips = (m[2] ? data.assets.filter((a) => a.id === m[2]) : shootClips(m[1])).filter((a) => a.hasProxy && a.duration);
  if (!clips.length) return;
  stopSkim();
  const total = clips.reduce((t, a) => t + a.duration, 0), v = document.createElement('video');
  v.className = 'skim'; v.muted = true; v.playsInline = true; v.preload = 'auto';
  const head = document.createElement('i'); head.className = 'head';
  const label = document.createElement('span'); label.className = 'skimname';
  f.append(v, head, label); f.dataset.skim = '1';
  skim = { f, v, head, label, clips, total, cur: null };
});
document.addEventListener('pointermove', (e) => {
  if (!skim) return;
  if (!skim.f.contains(e.target)) return stopSkim();
  const r = skim.f.getBoundingClientRect(), x = Math.min(Math.max((e.clientX - r.left) / r.width, 0), 0.999);
  let t = x * skim.total, clip = skim.clips[0];
  for (const a of skim.clips) { if (t < a.duration) { clip = a; break; } t -= a.duration; }
  if (skim.cur !== clip.id) { skim.cur = clip.id; skim.v.src = media(clip.id, 'proxy.mp4'); skim.label.textContent = clip.fileName; }
  if (skim.v.readyState >= 1) skim.v.currentTime = Math.min(t, clip.duration - 0.05); else skim.v.onloadedmetadata = () => { skim && (skim.v.currentTime = t); };
  skim.head.style.left = x * 100 + '%';
});
function stopSkim() { if (!skim) return; skim.v.remove(); skim.head.remove(); skim.label.remove(); delete skim.f.dataset.skim; skim = null; }
document.addEventListener('pointerleave', stopSkim);

/* ---------- Shoot page: every camera on one day timeline ---------- */
function timeline(s, clip) {
  const clips = shootClips(s.id).filter((a) => a.capturedAt);
  if (clips.length < 2) return '';
  const t0 = Math.min(...clips.map((a) => Date.parse(a.capturedAt))), t1 = Math.max(...clips.map((a) => Date.parse(a.capturedAt) + (a.duration || 0) * 1000));
  const span = Math.max(t1 - t0, 60_000), pct = (t) => ((t - t0) / span) * 100;
  const lanes = new Map(); for (const a of clips) lanes.set(camName(a), [...(lanes.get(camName(a)) || []), a]);
  const step = [60, 300, 900, 1800, 3600, 7200].find((m) => span / (m * 1000) <= 8) || 14400, ticks = [];
  for (let t = Math.ceil(t0 / (step * 1000)) * step * 1000; t <= t1; t += step * 1000) ticks.push(t);
  const hm = (t) => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  return `<div class="tl" id="tl" aria-label="Cameras over the day">
    <div class="axis">${ticks.map((t) => `<span class="n" style="left:${pct(t)}%">${hm(t)}</span>`).join('')}</div>
    ${[...lanes].map(([cam, list]) => `<div class="lane"><b title="${esc(cam)}">${esc(cam)}</b><div class="track2">${list.map((a) => {
      const st = Date.parse(a.capturedAt), w = Math.max(((a.duration || 1) * 1000 / span) * 100, 0.4);
      return `<button class="blk ${a.id === clip?.id ? 'on' : ''} ${a.rating ? 'rated' : ''} ${a.rejected ? 'rej' : ''} ${a.comments ? 'note' : ''}" style="left:${pct(st)}%;width:${w}%${a.hasPoster ? `;background-image:url('${media(a.id, 'poster.jpg')}')` : ''}"
        data-goclip="${esc(a.id)}" data-tip="${esc(a.fileName)} · ${hm(st)} · ${len(a.duration)}${a.rating ? ' · ' + '★'.repeat(a.rating) : ''}" aria-label="${esc(a.fileName)}"></button>`; }).join('')}</div></div>`).join('')}
  </div><p class="keys"><span><kbd>Space</kbd> play</span><span><kbd>J</kbd><kbd>K</kbd><kbd>L</kbd> shuttle</span><span><kbd>←</kbd><kbd>→</kbd> frame</span><span><kbd>↑</kbd><kbd>↓</kbd> clip</span><span><kbd>1</kbd>–<kbd>5</kbd> rate</span><span><kbd>X</kbd> reject</span><span><kbd>C</kbd> comment here</span><span><kbd>D</kbd> draw</span><span><kbd>I</kbd><kbd>O</kbd> in, out</span><span><kbd>⌘K</kbd> go anywhere</span></p>`;
}
const baseShootPage = shootPage;
shootPage = function (id) {
  const html = baseShootPage(id), s = data.shoots.find((x) => x.id === id);
  if (!s) return html;
  const clips = shootClips(id), clip = clips.find((a) => a.id === query.get('clip')) || clips[0];
  const prev = afterRender;
  afterRender = () => { prev?.(); strokes = []; $('#v')?.addEventListener('loadedmetadata', () => drawRange()); setTimeout(drawRange, 300); presence(); liveBar(); if (live.es && live.state) $('#v')?.addEventListener('loadedmetadata', () => liveApply(live.state), { once: true }); };
  return html.replace(/(<div class="track" id="track"[^]*?<\/div><\/div>)/, `$1${timeline(s, clip)}`)
    .replace('<label class="check"><input type="checkbox" name="at" checked>', '<button type="button" class="btn ghost" id="drawBtn" aria-pressed="false" title="Draw on the frame (D)">Draw</button><label class="check"><input type="checkbox" name="at" checked>');
};
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-goclip]'); if (!b) return;
  go(`shoots/${sub}?clip=${b.dataset.goclip}`);
});
document.addEventListener('pointermove', (e) => {
  const tl = e.target.closest?.('#tl'), b = e.target.closest?.('[data-tip]');
  let tip = $('#tl .tip');
  if (!tl || !b) { tip?.remove(); return; }
  if (!tip) { tip = document.createElement('div'); tip.className = 'tip'; tl.append(tip); }
  const r = tl.getBoundingClientRect(); tip.textContent = b.dataset.tip;
  tip.style.left = Math.min(e.clientX - r.left + 12, r.width - tip.offsetWidth - 4) + 'px'; tip.style.top = e.clientY - r.top - 36 + 'px';
});

/* ---------- Keyboard review on the shoot page ---------- */
let rate = 1;
document.addEventListener('keydown', async (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); return palette(); }
  if (page !== 'shoots' || !sub || typing(e) || e.metaKey || e.ctrlKey || e.altKey) return;
  const v = $('#v'), clips = shootClips(sub), i = clips.findIndex((a) => a.id === (query.get('clip') || clips[0]?.id)), a = clips[i];
  const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  const fps = a?.fps || 25;
  const handled = {
    ' ': () => v && (v.paused ? v.play() : v.pause()), k: () => { if (v) { v.pause(); rate = 1; v.playbackRate = 1; } },
    l: () => { if (!v) return; rate = v.paused || v.playbackRate < 1 ? 1 : Math.min(rate * 2, 8); v.playbackRate = rate; v.play(); },
    j: () => { if (!v) return; v.pause(); v.currentTime = Math.max(0, v.currentTime - (e.shiftKey ? 10 : 2)); },
    ArrowLeft: () => v && (v.pause(), v.currentTime = Math.max(0, v.currentTime - (e.shiftKey ? 1 : 1 / fps))),
    ArrowRight: () => v && (v.pause(), v.currentTime = Math.min(v.duration || 0, v.currentTime + (e.shiftKey ? 1 : 1 / fps))),
    ArrowUp: () => i > 0 && go(`shoots/${sub}?clip=${clips[i - 1].id}`), ArrowDown: () => i < clips.length - 1 && go(`shoots/${sub}?clip=${clips[i + 1].id}`),
    x: () => a && patchClip(a.id, { rejected: !a.rejected }), c: () => { const t = $('#composeForm textarea'); if (t) { v?.pause(); t.focus(); } },
  }[k] || (/^[0-5]$/.test(k) && a ? () => patchClip(a.id, { rating: Number(k) }) : null);
  if (!handled) return;
  e.preventDefault(); await handled();
});

/* ---------- Cmd-K: jump to any shoot, clip, project, client, person or page ---------- */
function palette() {
  if ($('.pal')) return;
  const PAGES = [['shoots', 'Library'], ['projects', 'Projects'], ['clients', 'Clients'], ['activity', 'Activity'], ['board', 'Board'], ['schedule', 'Schedule'],
    ['deliveries', 'Deliveries'], ['teams', 'Teams'], ['users', 'People'], ['trash', 'Trash'], ['server', 'Server'], ['settings', 'Settings'], ['account', 'Your account']];
  const all = [...PAGES.map(([p, n]) => ({ k: 'Page', n, go: p })),
    ...data.shoots.map((s) => ({ k: 'Shoot', n: s.name, sub: `${day(s.startAt)}, ${s.assetCount} clips`, img: poster(s.id), go: 'shoots/' + s.id })),
    ...data.projects.map((p) => ({ k: 'Project', n: p.name, sub: cap(p.status), go: 'projects/' + p.id })),
    ...data.clients.map((c) => ({ k: 'Client', n: c.name, sub: c.contact, go: 'clients/' + c.id })),
    ...data.users.map((u) => ({ k: 'Person', n: u.name, sub: u.email, go: 'users' })),
    ...data.assets.map((a) => ({ k: 'Clip', n: a.fileName, sub: camName(a), img: a.hasPoster ? a : null, go: `shoots/${a.shootId}?clip=${a.id}` }))];
  document.body.insertAdjacentHTML('beforeend', '<div class="pal" role="dialog" aria-label="Go to"><div><input placeholder="Go to a shoot, clip, project, person…" aria-label="Search"><ul role="listbox"></ul></div></div>');
  const box = $('.pal'), input = $('.pal input'), list = $('.pal ul');
  let hits = [], sel = 0;
  const draw = () => {
    const q = input.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    hits = (q.length ? all.filter((x) => q.every((w) => `${x.k} ${x.n} ${x.sub || ''}`.toLowerCase().includes(w))) : all.filter((x) => x.k === 'Page' || x.k === 'Shoot')).slice(0, 40);
    sel = Math.min(sel, Math.max(hits.length - 1, 0));
    list.innerHTML = hits.map((x, i) => `<li role="option" aria-selected="${i === sel}" data-i="${i}">${x.img ? `<img alt="" src="${media(x.img.id, 'poster.jpg')}">` : `<span class="k">${x.k}</span>`}<span>${esc(x.n)}</span>${x.sub ? `<small>${esc(x.sub)}</small>` : ''}</li>`).join('')
      || '<li class="dim">Nothing found</li>';
    list.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' });
  };
  const close = () => box.remove(), pick = (x) => { close(); if (x) go(x.go); };
  input.oninput = () => { sel = 0; draw(); };
  input.onkeydown = (e) => {
    if (e.key === 'Escape') return close();
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + hits.length) % Math.max(hits.length, 1); draw(); }
    if (e.key === 'Enter') pick(hits[sel]);
  };
  list.onclick = (e) => { const li = e.target.closest('[data-i]'); if (li) pick(hits[li.dataset.i]); };
  box.onclick = (e) => { if (e.target === box) close(); };
  draw(); input.focus();
}

/* ---------- Drag shoots onto a project ---------- */
let dragging = null;
document.addEventListener('dragstart', (e) => {
  const card = e.target.closest?.('.card'); if (!card || page !== 'shoots') return;
  const id = /#\/shoots\/([^?]+)/.exec(card.getAttribute('href') || '')?.[1]; if (!id) return;
  stopSkim();
  dragging = picked.size && picked.has(id) ? [...picked] : [id];
  e.dataTransfer.setData('text/plain', dragging.join(',')); e.dataTransfer.effectAllowed = 'move';
  const targets = [{ id: 'inbox', name: 'Inbox' }, ...editableProjects()];
  document.body.insertAdjacentHTML('beforeend', `<div class="tray" aria-label="Move to">${targets.map((p) => `<div data-dropproject="${esc(p.id)}">${esc(p.name)}</div>`).join('')}</div>`);
});
document.addEventListener('dragend', () => { $('.tray')?.remove(); dragging = null; });
document.addEventListener('dragover', (e) => {
  const t = e.target.closest?.('[data-dropproject]');
  document.querySelectorAll('.tray .over').forEach((x) => x !== t && x.classList.remove('over'));
  if (t && dragging) { e.preventDefault(); t.classList.add('over'); }
  if (e.dataTransfer?.types?.includes('Files') && !dragging) { e.preventDefault(); if (!$('.dropall')) document.body.insertAdjacentHTML('beforeend', '<div class="dropall">Drop footage to upload it to your Inbox</div>'); }
});
document.addEventListener('dragleave', (e) => { if (!e.relatedTarget) $('.dropall')?.remove(); });
document.addEventListener('drop', (e) => {
  const t = e.target.closest?.('[data-dropproject]');
  if (t && dragging) {
    e.preventDefault(); const ids = dragging, to = t.dataset.dropproject;
    $('.tray')?.remove(); dragging = null;
    return act(async () => { for (const id of ids) await api('/api/shoots/' + id, { method: 'PATCH', json: { projectId: to === 'inbox' ? null : to } }); picked.clear(); });
  }
  if (e.dataTransfer?.files?.length) { e.preventDefault(); $('.dropall')?.remove(); upload([...e.dataTransfer.files]); }
});

/* ---------- Drop files anywhere: resumable upload in 8 MB pieces, then the server imports them ---------- */
async function upload(files) {
  let box = $('.ups');
  if (!box) { document.body.insertAdjacentHTML('beforeend', '<div class="ups" role="status"></div>'); box = $('.ups'); }
  for (const f of files) {
    const row = document.createElement('div');
    row.innerHTML = `<div style="display:flex;justify-content:space-between;gap:8px"><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(f.name)}</span><span class="n dim">0%</span></div><div class="bar2"><i style="width:0"></i></div>`;
    box.append(row);
    const pct = row.querySelector('.n'), bar = row.querySelector('i');
    try {
      const u = await api('/api/uploads', { method: 'POST', json: { name: f.name, size: f.size, modifiedAt: new Date(f.lastModified).toISOString() } });
      for (let off = u.offset; off < f.size;) {
        const end = Math.min(off + 8 * 1024 * 1024, f.size);
        const r = await fetch('/api/uploads/' + u.id, { method: 'PATCH', headers: { authorization: 'Bearer ' + token, 'upload-offset': String(off), 'content-type': 'application/offset+octet-stream' }, body: f.slice(off, end) });
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Upload stopped');
        off = Number(r.headers.get('upload-offset')) || end;
        pct.textContent = Math.round((off / f.size) * 100) + '%'; bar.style.width = (off / f.size) * 100 + '%';
      }
      pct.textContent = 'Importing';
    } catch (err) { pct.textContent = err.message; pct.classList.add('bad'); }
  }
  setTimeout(() => { if (![...box.querySelectorAll('.n')].some((n) => /%$/.test(n.textContent))) box.remove(); }, 8000);
}

/* ---------- More review tools: in and out points, drawing on the frame, who else is here, Quick Look ---------- */
document.head.insertAdjacentHTML('beforeend', `<style>
.track .range{position:absolute;top:0;bottom:0;background:var(--amber-soft);border-left:2px solid var(--accent);border-right:2px solid var(--accent);pointer-events:none}
.player{position:relative}.ink{position:absolute;left:0;top:0;width:100%;aspect-ratio:16/9;z-index:2;cursor:crosshair;touch-action:none}.ink.view{pointer-events:none}
.drawbar{display:flex;align-items:center;gap:8px;font-size:13px;color:var(--muted)}
.here{display:flex;align-items:center;gap:6px;font-size:13px;color:var(--muted)}.here .ini{width:26px;height:26px;font-size:11px;box-shadow:0 0 0 2px var(--sheet)}.here .ini+.ini{margin-left:-10px}
.ql{position:fixed;inset:0;z-index:60;background:var(--scrim);display:grid;place-items:center;padding:24px}.ql>div{width:min(1100px,100%);background:#000;border-radius:var(--radius-lg);overflow:hidden;box-shadow:var(--shadow-popover)}
.ql video{display:block;width:100%;aspect-ratio:16/9;background:#000}.ql p{margin:0;padding:12px 16px;display:flex;gap:12px;align-items:center;color:#fff;font-size:14px;background:#111}.ql p span{margin-left:auto;opacity:.7}
.card.kb{box-shadow:0 0 0 3px var(--accent)}
</style>`);

const clipNow = () => (current ? data.assets.find((x) => x.id === current.clip.id) : null);
function drawRange() {
  const a = clipNow(), v = $('#v'), tr = $('#track'); if (!tr || !a) return;
  tr.querySelector('.range')?.remove();
  const d = v?.duration || a.duration; if (!d || (a.inPoint == null && a.outPoint == null)) return;
  const i = (a.inPoint ?? 0) / d * 100, o = (a.outPoint ?? d) / d * 100;
  tr.insertAdjacentHTML('beforeend', `<span class="range" style="left:${i}%;width:${Math.max(o - i, 0.5)}%" title="In ${clock(a.inPoint ?? 0)}, out ${clock(a.outPoint ?? d)}"></span>`);
}
function refreshClip() { const a = clipNow(); if (!a || !current) return; $('#inspector').innerHTML = inspector(current.shoot, a); mountClipControls(a); drawRange(); }

/* I and O set the selected range (it goes to Resolve with the clip); U clears it. Rating keys refresh the inspector. */
document.addEventListener('keydown', async (e) => {
  if (page !== 'shoots' || !sub || typing(e) || e.metaKey || e.ctrlKey || e.altKey || !current) return;
  const v = $('#v'), a = clipNow(), k = e.key.toLowerCase(); if (!a || !canEdit(current.shoot)) return;
  if (k === 'i' && v) { e.preventDefault(); await patchClip(a.id, { inPoint: Math.round(v.currentTime * 1000) / 1000, ...(a.outPoint != null && a.outPoint <= v.currentTime ? { outPoint: null } : {}) }); }
  else if (k === 'o' && v) { e.preventDefault(); await patchClip(a.id, { outPoint: Math.round(v.currentTime * 1000) / 1000, ...(a.inPoint != null && a.inPoint >= v.currentTime ? { inPoint: null } : {}) }); }
  else if (k === 'u') { e.preventDefault(); await patchClip(a.id, { inPoint: null, outPoint: null }); }
  else if (!/^[0-5x]$/.test(k)) return;
  setTimeout(refreshClip, 50);
});

/* Drawing: D (or the pen button) draws on the paused frame; the strokes go with the next comment. */
let strokes = [], drawing = false;
function takeDrawing() { const s = strokes; strokes = []; $('.ink:not(.view)')?.remove(); $('#drawBtn')?.setAttribute('aria-pressed', 'false'); return s.length ? s : undefined; }
function paint(cv, list, live) {
  const g = cv.getContext('2d'), r = cv.getBoundingClientRect(); cv.width = r.width * devicePixelRatio; cv.height = r.height * devicePixelRatio;
  g.scale(devicePixelRatio, devicePixelRatio); g.lineWidth = 3; g.lineCap = g.lineJoin = 'round'; g.strokeStyle = live ? '#E8A33D' : '#FFD27A'; g.shadowColor = 'rgba(0,0,0,.6)'; g.shadowBlur = 3;
  for (const st of list) { g.beginPath(); st.forEach(([x, y], i) => (i ? g.lineTo(x * r.width, y * r.height) : g.moveTo(x * r.width, y * r.height))); g.stroke(); }
}
function startDrawing() {
  const p = $('.player'), v = $('#v'); if (!p || !v) return;
  v.pause(); $('.ink.view')?.remove();
  let cv = $('.ink:not(.view)');
  if (!cv) { cv = document.createElement('canvas'); cv.className = 'ink'; p.prepend(cv); }
  $('#drawBtn')?.setAttribute('aria-pressed', 'true');
  paint(cv, strokes, true);
  cv.onpointerdown = (e) => { drawing = true; cv.setPointerCapture(e.pointerId); const r = cv.getBoundingClientRect(); strokes.push([[(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height]]); };
  cv.onpointermove = (e) => { if (!drawing) return; const r = cv.getBoundingClientRect(); strokes[strokes.length - 1].push([Math.min(Math.max((e.clientX - r.left) / r.width, 0), 1), Math.min(Math.max((e.clientY - r.top) / r.height, 0), 1)]); paint(cv, strokes, true); };
  cv.onpointerup = () => { drawing = false; if (strokes.at(-1)?.length < 2) strokes.pop(); };
  $('#composeForm textarea')?.focus();
}
document.addEventListener('keydown', (e) => { if (page === 'shoots' && sub && !typing(e) && !e.metaKey && !e.ctrlKey && e.key.toLowerCase() === 'd') { e.preventDefault(); startDrawing(); } });
/* A comment with a drawing: jump there, pause, show the strokes until playback starts. */
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-drawing]'); if (!b) return;
  e.stopImmediatePropagation(); const v = $('#v'), p = $('.player'); if (!v || !p) return;
  v.pause(); v.currentTime = Number(b.dataset.seek);
  $('.ink.view')?.remove(); const cv = document.createElement('canvas'); cv.className = 'ink view'; p.prepend(cv);
  paint(cv, JSON.parse(b.dataset.drawing), false);
  v.addEventListener('play', () => cv.remove(), { once: true });
}, true);

/* Who else is on this shoot: a heartbeat every 5 s and faces next to the title. */
let beat = null;
async function presence() {
  if (live.shootId && (page !== 'shoots' || sub !== live.shootId)) liveStop();
  if (page !== 'shoots' || !sub || !token) return;
  liveTick();
  const v = $('#v'), clip = clipNow();
  api('/api/presence', { method: 'POST', json: { shootId: sub, clipId: clip?.id, t: v?.currentTime || 0, playing: !!v && !v.paused } }).catch(() => {});
  const others = await api('/api/presence?shootId=' + sub).catch(() => []);
  let box = $('#here');
  if (!box) { $('.bar')?.insertAdjacentHTML('beforeend', '<span class="here" id="here"></span>'); box = $('#here'); }
  if (!box) return;
  box.innerHTML = others.length ? others.map((o) => `<span class="ini" title="${esc(o.name)}${o.clipId ? ' on ' + esc(data.assets.find((a) => a.id === o.clipId)?.fileName || 'a clip') + (o.playing ? ', playing' : '') + ' at ' + clock(o.t) : ''}">${initials(o.name)}</span>`).join('')
    + `<span>${others.length === 1 ? esc(others[0].name.split(' ')[0]) + ' is here' : others.length + ' people here'}</span>` : '';
}
setInterval(presence, 5000);

/* Live review: one person leads, everyone else on the shoot can follow play, pause, seeking and clip changes. */
const live = { shootId: null, leading: false, state: null, followers: 0, es: null };
function liveBar() {
  if (page !== 'shoots' || !sub || !$('#v')) return;
  let box = $('#live');
  if (!box) { $('.shoot')?.insertAdjacentHTML('beforebegin', '<div class="live" id="live" role="status" aria-live="polite"></div>'); box = $('#live'); }
  const s = live.state, mine = s && s.leaderId === me.user.id;
  box.innerHTML = live.leading ? `<span class="rec" aria-hidden="true"></span><span class="grow">Live session: you lead. ${live.followers ? live.followers + (live.followers === 1 ? ' person follows.' : ' people follow.') : 'Nobody follows yet.'} Play, pause and change clips; they follow.</span><button class="btn" id="liveEnd">End session</button>`
    : live.es && s ? `<span class="rec" aria-hidden="true"></span><span class="grow">Following ${esc(s.leaderName)}${s.playing ? '' : ', paused at ' + clock(s.t)}.</span><button class="btn" id="liveUnfollow">Stop following</button>`
    : s && !mine ? `<span class="rec" aria-hidden="true"></span><span class="grow">${esc(s.leaderName)} is leading a live session${s.playing ? '' : ', paused at ' + clock(s.t)}.</span><button class="btn primary" id="liveFollow">Follow</button>`
    : `<span class="grow dim">Review together: start a live session and everyone on this shoot can follow your player.</span><button class="btn" id="liveStart">Start live session</button>`;
}
function liveSend() {
  if (!live.leading) return;
  const v = $('#v'), c = clipNow();
  api('/api/presence/live', { method: 'POST', json: { shootId: live.shootId, clipId: c?.id, t: v?.currentTime || 0, playing: !!v && !v.paused } })
    .then((r) => { if (r.followers !== live.followers) { live.followers = r.followers; liveBar(); } }, (err) => { live.leading = false; alert(err.message); liveBar(); });
}
async function liveTick() {
  if (live.leading) return liveSend();
  if (live.es) return;
  const r = await api('/api/presence/live?shootId=' + sub).catch(() => null);
  live.state = r?.live || null; liveBar();
}
/** Follower: jump to the leader's clip and time; re-seek only when more than half a second off. */
function liveApply(s) {
  live.state = s;
  if (!s) { liveStop(); return; }
  const target = s.t + (s.playing ? (s.ago || 0) / 1000 : 0);
  if (s.clipId && s.clipId !== clipNow()?.id) { go(`shoots/${sub}?clip=${s.clipId}&t=${target.toFixed(2)}`); return; }
  const v = $('#v'); if (v) {
    if (Math.abs(v.currentTime - target) > 0.5) v.currentTime = target;
    if (s.playing && v.paused) v.play().catch(() => {}); else if (!s.playing && !v.paused) v.pause();
  }
  liveBar();
}
function liveFollow() {
  live.shootId = sub;
  live.es = new EventSource(`/api/presence/live/stream?shootId=${encodeURIComponent(sub)}&token=${encodeURIComponent(token)}`);
  live.es.onmessage = (e) => liveApply(JSON.parse(e.data));
  live.es.onerror = () => { liveStop(); };
  liveBar();
}
function liveStop() {
  if (live.leading) api('/api/presence/live?shootId=' + live.shootId, { method: 'DELETE' }).catch(() => {});
  live.es?.close(); Object.assign(live, { shootId: null, leading: false, es: null, followers: 0 });
  liveBar();
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.id === 'liveStart') { live.shootId = sub; live.leading = true; liveSend(); liveBar(); }
  if (b.id === 'liveEnd' || b.id === 'liveUnfollow') { liveStop(); live.state = null; liveTick(); }
  if (b.id === 'liveFollow') liveFollow();
});
for (const ev of ['play', 'pause', 'seeked']) document.addEventListener(ev, (e) => { if (e.target.id === 'v' && live.leading) liveSend(); }, true);
document.addEventListener('loadedmetadata', (e) => { if (e.target.id === 'v' && live.leading) liveSend(); }, true);

/* Library: arrow keys move between posters, Enter opens, Space plays the shoot in Quick Look. */
let kb = -1;
const cardsNow = () => [...document.querySelectorAll('.cards .card')];
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && $('.ql')) { $('.ql').remove(); return; }
  if (page !== 'shoots' || sub || typing(e) || e.metaKey || e.ctrlKey || e.altKey || $('.pal')) return;
  const list = cardsNow(); if (!list.length) return;
  const cols = Math.max(1, Math.round(list[0].parentElement.clientWidth / list[0].offsetWidth));
  const move = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: cols, ArrowUp: -cols }[e.key];
  if (move) { e.preventDefault(); kb = Math.min(Math.max(kb < 0 ? 0 : kb + move, 0), list.length - 1); list.forEach((c, i) => c.classList.toggle('kb', i === kb)); list[kb].scrollIntoView({ block: 'nearest' }); return; }
  if (kb < 0) return;
  if (e.key === 'Enter') { e.preventDefault(); list[kb].click(); }
  if (e.key === ' ') { e.preventDefault(); quickLook(/#\/shoots\/([^?]+)/.exec(list[kb].getAttribute('href'))[1]); }
});
function quickLook(shootId) {
  $('.ql')?.remove();
  const clips = shootClips(shootId).filter((a) => a.hasProxy), s = data.shoots.find((x) => x.id === shootId); if (!clips.length) return;
  let i = 0;
  document.body.insertAdjacentHTML('beforeend', `<div class="ql" role="dialog" aria-label="Quick Look"><div><video autoplay muted playsinline controls></video><p><b></b><span></span></p></div></div>`);
  const box = $('.ql'), v = box.querySelector('video');
  const show = () => { v.src = media(clips[i].id, 'proxy.mp4'); box.querySelector('b').textContent = `${s.name}: ${clips[i].fileName}`; box.querySelector('span').textContent = `${i + 1} of ${clips.length} · Space or Esc to close`; };
  v.onended = () => { if (i < clips.length - 1) { i++; show(); } };
  box.onclick = (e) => { if (e.target === box) box.remove(); };
  box.addEventListener('keydown', (e) => { if (e.key === ' ') { e.preventDefault(); box.remove(); } });
  show(); v.focus();
}
document.addEventListener('keydown', (e) => { if (e.key === ' ' && $('.ql') && document.activeElement?.tagName !== 'VIDEO') { e.preventDefault(); $('.ql').remove(); } }, true);

document.addEventListener('click', (e) => { if (e.target.closest('#drawBtn')) startDrawing(); });
