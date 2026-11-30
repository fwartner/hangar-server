/* Hangar web app: footage library, shoot page with proxy player, ratings and frame-accurate comments, search and
 * activity. Loaded after the inline script in admin.html and shares its globals (api, data, pages, render, go…). */
'use strict';
document.head.insertAdjacentHTML('beforeend', `<style>
.find input{height:30px;background:var(--sheet) no-repeat 10px 50%/16px url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%2386868E' stroke-width='1.5' stroke-linecap='round'%3E%3Ccircle cx='11' cy='11' r='7'/%3E%3Cpath d='M20 20l-4-4'/%3E%3C/svg%3E");padding-left:34px;font-size:13px}
.seg{display:inline-flex;gap:2px;padding:2px;background:var(--subtle);border:1px solid var(--hairline);border-radius:6px;flex-wrap:wrap}.seg button{height:24px;border:0;border-radius:4px;background:none;padding:0 10px;font:500 12.5px/1 var(--sans);color:var(--muted);cursor:pointer}.seg button:hover{color:var(--ink)}
.seg button[aria-pressed=true]{background:var(--sheet);color:var(--ink);box-shadow:0 0 0 1px var(--hairline),0 1px 2px rgba(0,0,0,.05)}
.month{display:flex;align-items:center;gap:8px;height:32px;margin:var(--space-6) 0 var(--space-3);padding:0 12px;border-radius:6px;background:var(--subtle);font:500 13px/1 var(--sans);color:var(--ink)}.month span{font-size:12px;font-weight:400;color:var(--muted)}.month:first-of-type{margin-top:0}
.cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(232px,1fr));gap:20px 12px}
.card{display:flex;flex-direction:column;text-decoration:none;color:inherit;background:none;border:0;border-radius:0}.card>span:last-child{display:flex;flex-direction:column;gap:2px;padding:var(--space-2) 0 0}.card:hover .frame{box-shadow:0 0 0 1px var(--accent)}.card .sub{font-size:12px}
.frame{display:block;position:relative;aspect-ratio:16/9;border-radius:6px;overflow:hidden;background:#000;box-shadow:0 0 0 1px var(--hairline)}.frame img{width:100%;height:100%;object-fit:cover;display:block}
.frame .len{position:absolute;right:6px;bottom:6px;padding:1px 5px;border-radius:4px;background:rgba(0,0,0,.7);color:#fff;font:500 11px/16px var(--mono)}
.card{position:relative}.card.on .frame,.card:focus-visible .frame{box-shadow:0 0 0 2px var(--accent)}
.pick{position:absolute;top:8px;left:8px;z-index:2;width:18px;height:18px;margin:0;accent-color:var(--amber);opacity:0;cursor:pointer}.card:hover .pick,.pick:checked,.pick:focus-visible{opacity:1}
.pickbar{position:sticky;top:8px;z-index:5;display:flex;flex-wrap:wrap;align-items:center;gap:10px;margin:0 0 20px;padding:8px 12px;border-radius:var(--radius-md);background:var(--surface);border:1px solid var(--input);box-shadow:var(--shadow)}.card:focus-visible{outline:0}.card b{font-weight:500;font-size:13px;display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.card .sub{margin:2px 0 0;display:block}
nav{overflow-x:auto;scrollbar-width:none}nav::-webkit-scrollbar{display:none}
.shoot{display:grid;grid-template-columns:minmax(0,1fr) 360px;gap:28px;align-items:start}
.back{display:inline-block;margin-bottom:12px;color:var(--dim);text-decoration:none;font-size:13px}.back:hover{color:var(--text)}
.player{background:#000;border:1px solid var(--line);border-radius:8px;overflow:hidden}.player video{display:block;width:100%;aspect-ratio:16/9;background:#000}
.track{position:relative;height:22px;margin:0 12px 10px;border-radius:4px;background:#1C1C1F;cursor:pointer}
.track i{position:absolute;top:4px;width:6px;height:14px;margin-left:-3px;border-radius:2px;background:var(--amber)}.track .ph{position:absolute;top:0;bottom:0;width:2px;background:#fff}
.pbar{display:flex;align-items:center;gap:12px;padding:8px 12px;color:#E6E6E3;font-size:13px}.pbar .n{font-size:12px;color:#fff}
.roll{margin:24px 0 10px;font:600 13px/20px var(--sans)}.roll span{font-weight:400;color:var(--dim)}
.strip{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:12px}
.strip a{display:flex;flex-direction:column;gap:4px;min-width:0;text-decoration:none;color:inherit;font:12px var(--mono)}
.hit{display:flex;flex-direction:column;gap:4px;min-width:0}.strip a.moment{display:block;font:12px/1.4 var(--sans);color:var(--dim)}.strip a.moment:hover{color:var(--ink)}
.strip a>span:not(.frame){overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.strip a[aria-current=true] .frame{box-shadow:0 0 0 2px var(--amber)}
.panel{background:var(--sheet);border:1px solid var(--hairline);border-radius:var(--radius-lg);padding:var(--space-4);display:flex;flex-direction:column;gap:12px}
.panel+.panel{margin-top:12px}.panel h2{font:600 13px/20px var(--sans);color:var(--ink)}
dl.kv{display:grid;grid-template-columns:auto 1fr;gap:6px 12px;margin:0;font-size:13px}dl.kv dt{color:var(--dim)}dl.kv dd{margin:0;text-align:right;font:12px var(--mono)}
.rate{display:flex;gap:2px}.rate button{width:28px;height:28px;border:0;background:none;font-size:18px;cursor:pointer;color:var(--input);padding:0}.rate button.on{color:var(--brand)}
.comment{display:flex;flex-direction:column;gap:4px;padding:10px 0;border-top:1px solid var(--row)}.comment:first-child{border-top:0}
.comment.reply{margin-left:16px}.comment.done .body{color:var(--dim)}
.comment header{display:flex;align-items:center;gap:8px;min-height:0;padding:0;background:none;border:0;font-size:13px}
.comment header b{font-weight:600}.comment .tools{display:flex;gap:2px}.comment .tools button{height:26px;padding:0 8px;font-size:12px}
.tc{border:0;background:var(--amber-soft);border-radius:4px;padding:1px 5px;font:500 11px var(--mono);cursor:pointer;color:#b4410f}
.mention{font-weight:600}
.compose{display:flex;flex-direction:column;gap:8px}.compose textarea{min-height:64px}.compose .row{display:flex;align-items:center;gap:8px}
.feed{display:flex;flex-direction:column}.feed a{display:flex;gap:16px;padding:12px 0;border-bottom:1px solid var(--row);text-decoration:none;color:inherit}
.feed a:hover{background:var(--subtle)}.feed a.new span{font-weight:600}.feed a.new time{color:var(--ink)}.feed a.new time::before{content:'';display:inline-block;width:6px;height:6px;border-radius:3px;background:var(--amber);margin:0 6px 1px 0}.feed time{width:68px;flex:none;color:var(--dim);font:12px var(--mono)}
.results h2{margin:28px 0 12px}
@media (max-width:1000px){.shoot{grid-template-columns:minmax(0,1fr)}}
@media (max-width:860px){.find{order:2;flex:1 0 100%}.find input{width:100%}}
@media (max-width:720px){.bar>div:first-child{flex:1 1 100%}.bar h1{font-size:17px}}
</style>`);

const media = (id, kind) => `/api/assets/${id}/${kind}?token=${encodeURIComponent(token)}`;
const clock = (s) => { s = Math.max(0, s || 0); const m = Math.floor(s / 60), r = s - m * 60; return `${m}:${r.toFixed(1).padStart(4, '0')}`; };
const len = (s) => { s = Math.round(s || 0); return s >= 3600 ? `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min` : s >= 60 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : `0:${String(s).padStart(2, '0')}`; };
const camName = (a) => `${a.camera.make} ${a.camera.model}`.trim() || 'Unknown camera';
const poster = (shootId) => data.assets.find((a) => a.shootId === shootId && a.hasPoster);
const frame = (a, extra = '') => `<span class="frame">${a?.hasPoster ? `<img loading="lazy" src="${media(a.id, 'poster.jpg')}" alt="">` : ''}${extra}</span>`;
const canEdit = (s) => isAdmin() || (!s.projectId ? s.createdBy === me.user.id : canIn(data.projects.find((p) => p.id === s.projectId)?.teamId, 'footage.edit'));
const withMentions = (text) => esc(text).replace(/@([\p{L}][\p{L}\p{N}._-]*(?:@[\w.-]+)?)/gu, '<span class="mention">@$1</span>');
const tableView = pages.shoots;

/* ---------- Library ---------- */
pages.shoots = () => (sub ? shootPage(sub) : library());

/* Library selection: pick shoots on their posters, then move, deliver or trash them together. */
const picked = new Set();
function drawPick() {
  for (const id of picked) if (!data.shoots.some((s) => s.id === id)) picked.delete(id);
  const bar = $('#pickBar'); if (!bar) return;
  const list = data.shoots.filter((s) => picked.has(s.id)), size = list.reduce((t, s) => t + (s.size || 0), 0), clips = list.reduce((t, s) => t + s.assetCount, 0);
  const one = new Set(list.map((s) => s.projectId)).size === 1 && list[0]?.projectId;
  const mergeable = list.length > 1 && new Set(list.map((s) => s.projectId)).size === 1 && list.every((s) => canEdit(s) && canDelete(s));
  bar.innerHTML = list.length ? `<div class="pickbar"><b>${list.length} ${list.length === 1 ? 'shoot' : 'shoots'} selected</b><span class="dim n">${clips} clips, ${bytes(size)}</span><span style="flex:1"></span>
    <select id="pickMove" aria-label="Move to" style="width:auto;min-width:180px"><option value="">Move to…</option><option value="inbox">Inbox</option>${options(editableProjects())}</select>
    ${mergeable ? '<button class="btn" id="pickMerge">Merge</button>' : ''}<button class="btn primary" id="pickDeliver" ${one ? '' : 'disabled title="Pick shoots from one project"'}>Create delivery</button>
    ${list.every(canDelete) ? '<button class="btn danger" id="pickTrash">Move to Trash</button>' : ''}<button class="btn ghost" id="pickClear">Clear</button></div>` : '';
  document.querySelectorAll('.card').forEach((c) => c.classList.toggle('on', picked.has(c.querySelector('.pick')?.dataset.pick)));
  const mv = $('#pickMove'); if (mv) mv.onchange = () => mv.value && act(async () => {
    for (const s of list) await api('/api/shoots/' + s.id, { method: 'PATCH', json: { projectId: mv.value === 'inbox' ? null : mv.value } }); picked.clear(); });
}
document.addEventListener('click', async (e) => {
  const pick = e.target.closest('.pick');
  if (pick) { e.preventDefault(); e.stopPropagation(); const id = pick.dataset.pick; if (picked.has(id)) picked.delete(id); else picked.add(id); setTimeout(() => { pick.checked = picked.has(id); }); return drawPick(); }
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.lib) { picked.clear(); return go('shoots' + ({ all: '', inbox: '?project=inbox', mine: '?mine=1' })[b.dataset.lib]); }
  if (b.id === 'pickClear') { picked.clear(); return drawPick(); }
  if (b.id === 'pickTrash') { const list = data.shoots.filter((s) => picked.has(s.id));
    return ask(`Move ${list.length} ${list.length === 1 ? 'shoot' : 'shoots'} to the Trash? They disappear from every app and can be restored from the Trash.`)
      .then((ok) => ok && act(async () => { for (const s of list) await api('/api/shoots/' + s.id, { method: 'DELETE' }); picked.clear(); })); }
  if (b.id === 'pickMerge') { const list = data.shoots.filter((s) => picked.has(s.id)).sort((x, y) => x.startAt.localeCompare(y.startAt)), [to, ...from] = list;
    return ask(`Merge ${list.length} shoots into “${to.name}”? Their clips move into it. Share links of the other shoots stop working.`, 'Merge')
      .then((ok) => ok && act(async () => { await api(`/api/shoots/${to.id}/merge`, { method: 'POST', json: { from: from.map((s) => s.id) } }); picked.clear(); })); }
  if (b.id === 'pickDeliver') { const list = data.shoots.filter((s) => picked.has(s.id));
    presetClips = data.assets.filter((a) => picked.has(a.shootId)).map((a) => a.id); presetProject = list[0].projectId;
    b.dataset.newdelivery = ''; }
}, true);
let presetClips = [], presetProject = null;

function library() {
  const view = localStorage.getItem('hangar.view') || 'grid', filter = query.get('project') || '', mine = query.get('mine') === '1';
  const inboxN = data.shoots.filter((s) => !s.projectId).length, tab = mine ? 'mine' : filter === 'inbox' ? 'inbox' : filter ? '' : 'all';
  const toggle = `<div class="bar"><h1>Library</h1>
    <span class="seg" role="group" aria-label="Show"><button data-lib="all" aria-pressed="${tab === 'all'}">All footage</button><button data-lib="inbox" aria-pressed="${tab === 'inbox'}">Inbox${inboxN ? ` <span class="n">${inboxN}</span>` : ''}</button><button data-lib="mine" aria-pressed="${tab === 'mine'}">Mine</button></span>
    <select id="libProject" aria-label="Project" style="width:auto;min-width:180px">${options(data.projects, filter === 'inbox' ? '' : filter, 'Any project')}</select>
    <span class="seg" role="group" aria-label="View"><button data-view="grid" aria-pressed="${view === 'grid'}">Grid</button><button data-view="list" aria-pressed="${view === 'list'}">List</button></span></div>`;
  afterRender = () => { $('#libProject').onchange = (e) => go('shoots' + (e.target.value ? '?project=' + e.target.value : '')); };
  if (view === 'list') return toggle + tableView().replace(/<div class="bar"><h1>Shoots<\/h1>/, '<div class="bar"><h2>Shoots</h2>');
  let rows = [...data.shoots].sort((a, b) => b.startAt.localeCompare(a.startAt));
  if (filter === 'inbox') rows = rows.filter((s) => !s.projectId); else if (filter) rows = rows.filter((s) => s.projectId === filter);
  if (mine) rows = rows.filter((s) => s.createdBy === me.user.id);
  afterRender = ((prev) => () => { prev?.(); drawPick(); })(afterRender);
  if (!rows.length) return toggle + `<p class="dim">No footage here yet. Upload from the Mac or iPhone app, or drop card dumps into the ingest folder.</p>`;
  const months = new Map();
  for (const s of rows) { const k = new Date(s.startAt).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }); months.set(k, [...(months.get(k) || []), s]); }
  const clips = data.assets.filter((a) => rows.some((s) => s.id === a.shootId)), sum = (k) => rows.reduce((t, s) => t + (s[k] || 0), 0);
  const stats = `<div class="stat"><div><b>${rows.length}</b><span>${rows.length === 1 ? 'shoot' : 'shoots'}</span></div><div><b>${clips.length}</b><span>clips</span></div>
    <div><b>${new Set(clips.map(camName)).size}</b><span>cameras</span></div><div><b>${len(sum('runtime'))}</b><span>footage</span></div><div><b>${bytes(sum('size'))}</b><span>on disk</span></div></div>`;
  return toggle + stats + '<div id="pickBar"></div>' + [...months].map(([m, list]) => `<h2 class="month">${esc(m)}<span class="n">${list.length} ${list.length === 1 ? 'shoot' : 'shoots'}, ${len(list.reduce((t, s) => t + (s.runtime || 0), 0))}</span></h2><div class="cards">${list.map((s) => `<a class="card ${picked.has(s.id) ? 'on' : ''}" href="#/shoots/${esc(s.id)}"><input type="checkbox" class="pick" data-pick="${esc(s.id)}" ${picked.has(s.id) ? 'checked' : ''} aria-label="Select ${esc(s.name)}">
    ${frame(poster(s.id), `<span class="len n">${len(s.runtime)}</span>`)}<span><b>${esc(s.name)}</b><span class="sub n">${day(s.startAt)}, ${s.assetCount} ${s.assetCount === 1 ? 'clip' : 'clips'}${s.place ? ', ' + esc(s.place) : ''}</span>
    <span class="sub">${cams(s)}${s.projectId ? ' · ' + name('projects', s.projectId) : ' · Inbox'}</span></span></a>`).join('')}</div>`).join('');
}

/* ---------- Shoot page: clips by camera, player, inspector, comments ---------- */
function shootPage(id) {
  const s = data.shoots.find((x) => x.id === id);
  if (!s) return `<a class="back" href="#/shoots">‹ Library</a><p class="dim">This shoot is gone, or you can't see it.</p>`;
  const clips = data.assets.filter((a) => a.shootId === id).sort((a, b) => a.capturedAt.localeCompare(b.capturedAt));
  const clip = clips.find((a) => a.id === query.get('clip')) || clips[0];
  const rolls = new Map();
  for (const a of clips) { const k = `${a.camera.roll}|${camName(a)}`; rolls.set(k, [...(rolls.get(k) || []), a]); }
  const edit = canEdit(s);
  afterRender = () => clip && mountClip(s, clip, Number(query.get('t')) || 0);
  return `<a class="back" href="#/shoots">‹ Library</a>
    <div class="bar"><div style="flex:1;min-width:0"><h1>${esc(s.name)}</h1><p class="dim" style="margin:4px 0 0">${day(s.startAt)}${s.place ? ', ' + esc(s.place) : ''}, ${s.assetCount} clips, ${len(s.runtime)}, ${bytes(s.size)}</p></div>
      ${edit ? `<select data-shoot="${esc(s.id)}" aria-label="Project" style="width:auto;min-width:180px">${options(data.projects, s.projectId, 'Inbox')}</select>` : ''}
      <button class="btn" data-share="${esc(s.id)}">Share</button><a class="btn" style="display:inline-flex;align-items:center;text-decoration:none" href="/api/shoots/${esc(s.id)}/fcpxml?token=${encodeURIComponent(token)}">Resolve timeline</a>
      ${edit ? `<button class="btn ghost" data-rename="${esc(s.id)}">Rename</button>` : ''}${canDelete(s) ? `<button class="btn ghost danger" data-delshoot="${esc(s.id)}">Delete</button>` : ''}</div>
    <div class="shoot"><section>
      ${clip ? `<div class="player">${clip.hasProxy ? `<video id="v" controls playsinline preload="metadata" src="${media(clip.id, 'proxy.mp4')}" ${clip.hasPoster ? `poster="${media(clip.id, 'poster.jpg')}"` : ''}></video>`
        : `<p style="padding:48px 16px;margin:0;color:#E6E6E3;text-align:center">The proxy for this clip is still being made. <a style="color:#fff" href="${media(clip.id, 'original')}">Download the original</a></p>`}
        <div class="pbar"><span class="n" id="tcNow">0:00.0</span><span style="flex:1"></span><span class="n">${esc(clip.fileName)}</span></div>
        <div class="track" id="track" title="Comments on the timeline"><span class="ph" id="ph"></span></div></div>` : '<p class="dim">No clips in this shoot.</p>'}
      ${[...rolls].map(([k, list]) => { const [roll, cam] = k.split('|'); return `<h3 class="roll">${esc(cam)} <span class="n">${esc(roll)} roll, ${list.length} ${list.length === 1 ? 'clip' : 'clips'}, ${len(list.reduce((t, a) => t + (a.duration || 0), 0))}</span></h3>
        <div class="strip">${list.map((a) => `<a href="#/shoots/${esc(s.id)}?clip=${esc(a.id)}" aria-current="${a.id === clip?.id}">${frame(a, `<span class="len n">${len(a.duration)}</span>`)}
          <span class="n">${esc(a.fileName)}${a.rating ? ` <span style="color:var(--amber)">${'★'.repeat(a.rating)}</span>` : ''}${a.comments ? ` <span class="dim">, ${a.comments} ${a.comments === 1 ? 'comment' : 'comments'}</span>` : ''}</span></a>`).join('')}</div>`; }).join('')}
    </section>
    <aside>${clip ? `<div class="panel" id="inspector">${inspector(s, clip)}</div>
      <div class="panel"><h2>Comments</h2><div id="comments"><p class="dim">Loading</p></div>
        <form class="compose" id="composeForm"><input type="hidden" name="parentId"><p class="dim" id="replyTo" style="margin:0;font-size:12px"></p>
          <textarea name="body" placeholder="Comment, or @mention someone" aria-label="Comment"></textarea>
          <div class="row"><label class="check"><input type="checkbox" name="at" checked> At <span class="n" id="atNow">0:00.0</span></label><span style="flex:1"></span><button class="btn primary">Comment</button></div></form></div>` : ''}</aside></div>`;
}

function inspector(s, a) {
  const edit = canEdit(s);
  return `<h2>${esc(a.fileName)}</h2><dl class="kv">
    <dt>Camera</dt><dd>${esc(camName(a))}</dd><dt>Recorded</dt><dd class="n">${when(a.capturedAt)}</dd><dt>Length</dt><dd class="n">${len(a.duration)}</dd>
    ${a.width ? `<dt>Format</dt><dd class="n">${a.width} × ${a.height}${a.fps ? `, ${Math.round(a.fps * 100) / 100} fps` : ''}</dd>` : ''}
    ${a.codec ? `<dt>Codec</dt><dd>${esc(a.codec)}${a.bitDepth ? `, ${a.bitDepth}-bit` : ''}</dd>` : ''}${a.colorProfile ? `<dt>Colour</dt><dd>${esc(a.colorProfile)}</dd>` : ''}
    <dt>Size</dt><dd class="n">${bytes(a.size)}</dd></dl>
    <div class="rate" role="group" aria-label="Rating">${[1, 2, 3, 4, 5].map((n) => `<button ${edit ? '' : 'disabled'} data-rate="${a.id}|${n === a.rating ? 0 : n}" class="${n <= a.rating ? 'on' : ''}" aria-label="${n} ${n === 1 ? 'star' : 'stars'}">★</button>`).join('')}</div>
    ${edit ? `<label>Tags<input id="clipTags" value="${esc((a.tags || []).join(', '))}" placeholder="opener, skyline"></label>
      <label class="check"><input type="checkbox" id="clipReject" ${a.rejected ? 'checked' : ''}> Reject this clip</label>` : (a.tags || []).length ? `<p class="dim" style="margin:0">${esc(a.tags.join(', '))}</p>` : ''}
    <a class="btn" style="display:inline-flex;align-items:center;justify-content:center;text-decoration:none" href="${media(a.id, 'original')}">Download original</a>
    ${edit && data.assets.some((x) => x.shootId === s.id && x.capturedAt < a.capturedAt) ? `<button class="btn" data-split="${esc(a.id)}" title="This clip and every later one become a new shoot">Split shoot here</button>` : ''}`;
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-split]'); if (!b) return;
  const a = data.assets.find((x) => x.id === b.dataset.split), s = data.shoots.find((x) => x.id === a?.shootId); if (!s) return;
  const later = data.assets.filter((x) => x.shootId === s.id && x.capturedAt >= a.capturedAt).map((x) => x.id);
  modal({ title: `Split ${later.length} ${later.length === 1 ? 'clip' : 'clips'} into a new shoot`, input: `${s.name} 2`, ok: 'Split' }).then((name) => name && act(async () => {
    const n = await api(`/api/shoots/${s.id}/split`, { method: 'POST', json: { assetIds: later, name } }); go('shoots/' + n.id); }));
});

let current = null; // { shoot, clip, comments }

async function mountClip(s, a, t) {
  current = { shoot: s, clip: a, comments: [] };
  const v = $('#v'), nowEl = $('#tcNow'), atEl = $('#atNow');
  if (v) {
    v.addEventListener('loadedmetadata', () => { if (t) v.currentTime = t; drawMarks(); }, { once: true });
    v.addEventListener('timeupdate', () => { const c = clock(v.currentTime); nowEl.textContent = c; if (atEl) atEl.textContent = c; const ph = $('#ph'); if (ph && v.duration) ph.style.left = (v.currentTime / v.duration * 100) + '%'; });
    $('#track').onclick = (e) => { if (!v.duration) return; const r = e.currentTarget.getBoundingClientRect(); v.currentTime = (e.clientX - r.left) / r.width * v.duration; };
  }
  $('#composeForm').onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target), body = String(f.get('body') || '').trim();
    if (!body) return;
    try {
      await api(`/api/assets/${a.id}/comments`, { method: 'POST', json: { body, parentId: f.get('parentId') || undefined, timecode: f.get('at') && v ? Math.round(v.currentTime * 100) / 100 : undefined, drawing: takeDrawing() } });
      e.target.reset(); $('#replyTo').textContent = ''; a.comments = (a.comments || 0) + 1; loadComments();
    } catch (err) { notice(err.message); }
  };
  const tags = $('#clipTags');
  if (tags) tags.onchange = () => patchClip(a.id, { tags: tags.value.split(',').map((x) => x.trim()).filter(Boolean) });
  const rej = $('#clipReject');
  if (rej) rej.onchange = () => patchClip(a.id, { rejected: rej.checked });
  loadComments();
}

function drawMarks() {
  const v = $('#v'), tr = $('#track');
  if (!v || !tr || !v.duration) return;
  tr.querySelectorAll('i').forEach((x) => x.remove());
  for (const c of current.comments) if (c.timecode != null && !c.parentId) tr.insertAdjacentHTML('beforeend', `<i style="left:${Math.min(100, c.timecode / v.duration * 100)}%" title="${esc(c.author?.name || '')}: ${esc(c.body.slice(0, 80))}"></i>`);
}

async function loadComments() {
  const box = $('#comments'); if (!box || !current) return;
  try { current.comments = await api(`/api/assets/${current.clip.id}/comments`); } catch (e) { box.innerHTML = `<p class="err">${esc(e.message)}</p>`; return; }
  const top = current.comments.filter((c) => !c.parentId), edit = canEdit(current.shoot);
  const one = (c) => `<div class="comment ${c.parentId ? 'reply' : ''} ${c.resolved ? 'done' : ''}"><header><b>${esc(c.author?.name || 'Former member')}</b>
      ${c.timecode != null ? `<button class="tc n" data-seek="${c.timecode}" ${c.drawing ? `data-drawing='${esc(JSON.stringify(c.drawing))}'` : ''}>${clock(c.timecode)}${c.drawing ? ' ✎' : ''}</button>` : ''}<span class="dim n" style="font-size:12px">${when(c.createdAt)}</span>
      ${c.resolved ? '<span class="dim" style="font-size:12px">Resolved</span>' : ''}</header>
    <div class="body">${withMentions(c.body)}</div>
    <div class="tools">${c.parentId ? '' : `<button class="btn ghost" data-reply="${c.id}|${esc(c.author?.name || '')}">Reply</button>`}
      ${!c.parentId && edit && current.shoot.projectId ? `<button class="btn ghost" data-maketask="${c.id}">Make task</button>` : ''}
      ${!c.parentId && edit ? `<button class="btn ghost" data-resolve="${c.id}|${!c.resolved}">${c.resolved ? 'Reopen' : 'Resolve'}</button>` : ''}
      ${c.author?.id === me.user.id || isAdmin() ? `<button class="btn ghost danger" data-delcomment="${c.id}">Delete</button>` : ''}</div></div>`;
  box.innerHTML = top.length ? top.map((c) => one(c) + current.comments.filter((r) => r.parentId === c.id).map(one).join('')).join('')
    : '<p class="dim" style="margin:0">No comments yet. Pause where something needs work and write it down.</p>';
  drawMarks();
}

async function patchClip(id, json) {
  try { const out = await api('/api/assets/' + id, { method: 'PATCH', json }); Object.assign(data.assets.find((x) => x.id === id) || {}, out); }
  catch (e) { notice(e.message); }
}

document.addEventListener('click', async (e) => {
  const b = e.target.closest('button'); if (!b) return;
  const d = b.dataset;
  if (d.view) { localStorage.setItem('hangar.view', d.view); return render(); }
  if (d.seek) { const v = $('#v'); if (v) { v.currentTime = Number(d.seek); v.play().catch(() => {}); } return; }
  if (d.rate) {
    const [id, n] = d.rate.split('|'); await patchClip(id, { rating: Number(n) });
    const a = data.assets.find((x) => x.id === id); if (a && current) { $('#inspector').innerHTML = inspector(current.shoot, a); mountClipControls(a); }
    return;
  }
  if (d.reply) { const [id, who] = d.reply.split('|'); const f = $('#composeForm'); f.parentId.value = id; $('#replyTo').textContent = `Replying to ${who}`; f.body.focus(); return; }
  if (d.resolve) { const [id, v] = d.resolve.split('|'); try { await api('/api/comments/' + id, { method: 'PATCH', json: { resolved: v === 'true' } }); loadComments(); } catch (err) { notice(err.message); } return; }
  if (d.delcomment) { if (!(await ask('Delete this comment and its replies?'))) return; try { await api('/api/comments/' + d.delcomment, { method: 'DELETE' }); loadComments(); } catch (err) { notice(err.message); } return; }
  if (d.share) {
    const v = await form('Share link', [
      { key: 'expiresDays', label: 'Expires after (days, empty = never)', type: 'number', value: '' },
      { key: 'minRating', label: 'Only clips rated at least', type: 'select', options: [0, 1, 2, 3, 4, 5].map((n) => `<option value="${n}">${n ? '★'.repeat(n) : 'All clips'}</option>`).join('') },
      { key: 'download', label: 'Downloads', type: 'select', options: '<option value="1">Allowed</option><option value="0">View only</option>' },
      { key: 'password', label: 'Password (optional)', type: 'password', value: '' }], 'Create link');
    if (!v) return;
    try {
      const sh = await api('/api/shares', { method: 'POST', json: { shootId: d.share, expiresDays: v.expiresDays ? Number(v.expiresDays) : undefined, minRating: Number(v.minRating) || 0, download: v.download === '1', password: v.password || undefined } });
      await navigator.clipboard?.writeText(sh.url).catch(() => {});
      await form('Share link ready', [{ key: 'url', label: 'Copied to the clipboard', value: sh.url, full: true }], 'Done');
    } catch (err) { notice(err.message); }
  }
});
function mountClipControls(a) {
  const tags = $('#clipTags'); if (tags) tags.onchange = () => patchClip(a.id, { tags: tags.value.split(',').map((x) => x.trim()).filter(Boolean) });
  const rej = $('#clipReject'); if (rej) rej.onchange = () => patchClip(a.id, { rejected: rej.checked });
}

/* ---------- Search ---------- */
pages.search = async () => {
  const q = query.get('q') || '';
  if (!q.trim()) return '<h1>Search</h1><p class="dim">Search shoots and clips by name, place, camera, codec, tags, notes or comments.</p>';
  const r = await api('/api/search?q=' + encodeURIComponent(q));
  if (!r.shoots.length && !r.clips.length) return `<h1>Nothing found for “${esc(q)}”</h1><p class="dim">Try fewer or shorter words: “alst” finds Alster.</p>`;
  return `<div class="results"><h1>Results for “${esc(q)}”</h1>
    ${r.shoots.length ? `<h2>Shoots</h2><div class="cards">${r.shoots.map((s) => `<a class="card" href="#/shoots/${esc(s.id)}">${frame(poster(s.id))}<span><b>${esc(s.name)}</b><span class="sub n">${day(s.startAt)}, ${s.assetCount} clips</span></span></a>`).join('')}</div>` : ''}
    ${r.clips.length ? `<h2>Clips</h2><div class="strip">${r.clips.map((a) => `<div class="hit"><a href="#/shoots/${esc(a.shootId)}?clip=${esc(a.id)}">${frame(a, `<span class="len n">${len(a.duration)}</span>`)}<span class="n">${esc(a.fileName)}</span><span class="dim">${esc(a.shootName)}, ${esc(camName(a))}</span></a>${(a.moments || []).map((m) => `<a class="moment" href="#/shoots/${esc(a.shootId)}?clip=${esc(a.id)}&t=${m.t}"><span class="tc">${clock(m.t)}</span> ${m.kind === 'speech' ? `“${esc(m.text)}”` : `Seen: ${esc(m.text)}`}</a>`).join('')}</div>`).join('')}</div>` : ''}</div>`;
};
document.addEventListener('submit', (e) => {
  if (e.target.id !== 'findForm') return;
  e.preventDefault();
  const q = new FormData(e.target).get('q');
  go('search?q=' + encodeURIComponent(String(q || '')));
});

/* ---------- Activity ---------- */
const FEED = { all: ['All'], unread: ['Unread'], mentions: ['Mentions', (i) => i.kind.startsWith('comment.')], clients: ['Clients', (i) => i.kind === 'delivery.note' || i.kind === 'delivery.decision'],
  imports: ['Imports', (i) => i.kind === 'upload.imported'], work: ['Work', (i) => /^(task|shootday|project)\./.test(i.kind)], system: ['System', (i) => /^(user|trash|share)\./.test(i.kind)] };
pages.activity = async () => {
  const r = await api('/api/activity?limit=200'), f = FEED[query.get('show')] ? query.get('show') : 'all';
  const isNew = (i) => (!r.seenAt || i.createdAt > r.seenAt) && i.actor?.id !== me.user.id, fresh = r.items.filter(isNew).length;
  const items = r.items.filter(f === 'unread' ? isNew : FEED[f][1] || (() => true));
  const tabs = `<span class="seg" role="group" aria-label="Show">${Object.entries(FEED).map(([k, [label]]) => `<button data-feed="${k}" aria-pressed="${k === f}">${label}${k === 'unread' && fresh ? ` <span class="n">${fresh}</span>` : ''}</button>`).join('')}</span>`;
  const head = `<div class="bar"><h1>Activity</h1>${fresh ? '<button class="btn" id="markRead">Mark all as read</button>' : ''}</div><div style="margin:0 0 20px">${tabs}</div>`;
  if (!items.length) return head + `<p class="dim">${f === 'all' ? 'Uploads, comments, shares and project changes from your teams show up here.' : 'Nothing here.'}</p>`;
  const days = new Map();
  for (const i of items) { const k = day(i.createdAt); days.set(k, [...(days.get(k) || []), i]); }
  return head + [...days].map(([d, list]) => `<h2 class="month">${esc(d)}</h2><div class="feed">${list.map((i) => `<a href="${esc(i.link)}" class="${isNew(i) ? 'new' : ''}"><time class="n">${new Date(i.createdAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</time><span>${esc(i.text)}</span></a>`).join('')}</div>`).join('');
};
document.addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.feed) return go('activity' + (b.dataset.feed === 'all' ? '' : '?show=' + b.dataset.feed));
  if (b.id === 'markRead') api('/api/activity/seen', { method: 'POST' }).then(() => { unread = 0; render(); });
});

/* ---------- Live updates: unread count and a quiet library refresh when the server changes ---------- */
const baseLoad = load;
load = async () => { await baseLoad(); unread = (await api('/api/activity/unread').catch(() => ({ count: 0 }))).count; };
let source = null, pendingRefresh = null;
function listen() {
  if (source || !token) return;
  source = new EventSource('/api/events?token=' + encodeURIComponent(token));
  source.onmessage = () => {
    clearTimeout(pendingRefresh);
    pendingRefresh = setTimeout(async () => {
      if (!token) return;
      await load().catch(() => {});
      // Don't pull the page out from under someone watching a clip or typing.
      if ((page === 'shoots' && !sub) || page === 'activity') render();
      else { const b = $('.rail [data-page=activity]'); if (b) { b.querySelector('.badge')?.remove(); if (unread) b.insertAdjacentHTML('beforeend', `<span class="badge n">${unread > 9 ? '9+' : unread}</span>`); } }
    }, 800);
  };
  source.onerror = () => { source.close(); source = null; setTimeout(listen, 5000); };
}
const baseRender = render;
render = async () => { await baseRender(); listen(); };

/* ---------- Deliveries: versions sent to clients, their notes and decisions ---------- */
const STATUS = { draft: 'Draft', sent: 'Waiting for the client', approved: 'Approved', changes: 'Changes requested' };
const statusText = (d) => `<span class="${d.status === 'approved' ? 'ok' : d.status === 'changes' ? 'bad' : 'dim'}" style="font-size:13px;font-weight:500">${STATUS[d.status] || d.status}</span>`;
const editableProjects = () => data.projects.filter((p) => canIn(p.teamId, 'work.edit'));

pages.deliveries = async () => (sub ? deliveryPage(sub) : deliveryList());

async function deliveryList() {
  const list = await api('/api/deliveries');
  return `<div class="bar"><h1>Deliveries</h1>${editableProjects().length ? '<button class="btn primary" data-newdelivery="">New delivery</button>' : ''}</div>
    <p class="lede">Cuts you send to clients. They watch, leave notes at the exact moment and approve or ask for changes, without an account.</p>
    ${list.length ? `<div class="wrap"><table><tr><th>Delivery</th><th>Project</th><th class="r">Version</th><th>Status</th><th class="r">Notes</th><th>Sent</th></tr>
    ${list.map((d) => { const v = d.versions[d.versions.length - 1]; const notes = d.versions.reduce((n, x) => n + x.notes.filter((y) => !y.fromTeam).length, 0);
      return `<tr><td><a href="#/deliveries/${esc(d.id)}" style="font-weight:600;text-decoration:none">${esc(d.title)}</a></td><td>${name('projects', d.projectId)}</td>
        <td class="r n">${v.number}</td><td>${statusText(d)}</td><td class="r n">${notes}</td><td class="n" style="color:var(--body)">${d.sentAt ? day(d.sentAt) : 'Not yet'}</td></tr>`; }).join('')}</table></div>`
    : '<p class="dim">No deliveries yet.</p>'}`;
}

async function deliveryPage(id) {
  let d;
  try { d = await api('/api/deliveries/' + id); } catch (e) { return `<a class="back" href="#/deliveries">‹ Deliveries</a><p class="dim">${esc(e.message)}</p>`; }
  const v = d.versions.find((x) => x.number === Number(query.get('v'))) || d.versions[d.versions.length - 1], p = data.projects.find((x) => x.id === d.projectId);
  const edit = canIn(p?.teamId, 'work.edit');
  const clip = (aid) => data.assets.find((a) => a.id === aid) || { id: aid, fileName: 'Clip no longer in the library' };
  afterRender = () => {
    for (const f of document.querySelectorAll('form[data-reply]')) f.onsubmit = async (e) => {
      e.preventDefault(); const body = new FormData(f).get('body');
      try { await api(`/api/deliveries/${d.id}/notes`, { method: 'POST', json: { versionId: v.id, assetId: f.dataset.reply, body } }); render(); } catch (err) { notice(err.message); }
    };
  };
  return `<a class="back" href="#/deliveries">‹ Deliveries</a>
    <div class="bar"><div style="flex:1;min-width:0"><h1>${esc(d.title)}</h1><p class="dim" style="margin:4px 0 0">${name('projects', d.projectId)}, ${statusText(d)}${d.recipients.length ? `, for ${esc(d.recipients.join(', '))}` : ''}${d.sentAt ? (d.openedAt ? `, opened ${when(d.openedAt)}` : `, not opened yet${d.remindedAt ? `, reminded ${day(d.remindedAt)}` : ''}`) : ''}</p></div>
      <button class="btn" data-copy="${esc(d.url)}">Copy client link</button>
      ${edit ? `<button class="btn" data-newversion="${esc(d.id)}">New version</button><button class="btn" data-editdelivery="${esc(d.id)}">Settings</button>
      <button class="btn primary" data-senddelivery="${esc(d.id)}">${d.sentAt ? 'Send again' : 'Send to client'}</button><button class="btn ghost danger" data-deldelivery="${esc(d.id)}">Delete</button>` : ''}</div>
    ${d.message ? `<p class="lede" style="white-space:pre-line">${esc(d.message)}</p>` : ''}
    ${d.versions.length > 1 ? `<span class="seg" role="group" aria-label="Versions" style="margin-bottom:20px">${d.versions.map((x) => `<button data-page="deliveries/${esc(d.id)}?v=${x.number}" aria-pressed="${x.id === v.id}">Version ${x.number}</button>`).join('')}</span>` : ''}
    ${v.decision ? `<p class="note" style="max-width:none">${v.decision === 'approved' ? 'Approved' : 'Changes requested'} by ${esc(v.decidedBy)} on ${when(v.decidedAt)}${v.decisionNote ? `: ${esc(v.decisionNote)}` : ''}</p>` : `<p class="dim">Version ${v.number}${v.note ? `: ${esc(v.note)}` : ''}. Waiting for the client.</p>`}
    <div style="display:flex;flex-direction:column;gap:20px">${v.assetIds.map((aid) => { const a = clip(aid), notes = v.notes.filter((n) => n.assetId === aid);
      return `<div class="panel" style="display:grid;grid-template-columns:240px minmax(0,1fr);gap:20px;align-items:start">
        <a href="#/shoots/${esc(a.shootId || '')}?clip=${esc(aid)}" style="text-decoration:none;color:inherit;display:flex;flex-direction:column;gap:4px">${frame(a, a.duration ? `<span class="len n">${len(a.duration)}</span>` : '')}<span class="n" style="font-size:12px">${esc(a.fileName)}</span></a>
        <div>${notes.length ? notes.map((n) => `<div class="comment"><header><b>${esc(n.author)}</b>${n.fromTeam ? ' <span class="dim" style="font-size:12px">team</span>' : ''}
          ${n.timecode != null ? `<span class="tc n">${clock(n.timecode)}</span>` : ''}<span class="dim n" style="font-size:12px">${when(n.createdAt)}</span></header><div class="body">${esc(n.body)}</div></div>`).join('') : '<p class="dim" style="margin:0">No notes on this clip yet.</p>'}
          ${edit && notes.length ? `<form class="compose" data-reply="${esc(aid)}" style="margin-top:10px"><textarea name="body" placeholder="Reply to the client" required style="min-height:52px"></textarea><div class="row"><span style="flex:1"></span><button class="btn">Reply</button></div></form>` : ''}</div></div>`; }).join('')}</div>`;
}

/** Dialog with the delivery settings and a clip picker grouped by shoot (clips from the project's shoots). */
function deliveryDialog(title, d, projectId, withSettings, withClips, submit) {
  const f = $('#dlgForm'), shoots = data.shoots.filter((s) => s.projectId === projectId).sort((a, b) => b.startAt.localeCompare(a.startAt));
  const picked = new Set(d?.versions?.[d.versions.length - 1]?.assetIds || presetClips);
  f.innerHTML = `<h2>${esc(title)}</h2><div class="grid">
    ${withSettings ? `${d ? '' : `<label class="full">Project<select name="projectId" id="dlvProject">${options(editableProjects(), projectId)}</select></label>`}
      <label class="full">Title<input name="title" required value="${esc(d?.title || '')}" placeholder="Image film, cut 4"></label>
      <label class="full">Message to the client<textarea name="message" placeholder="Here is the new cut with your notes from Monday.">${esc(d?.message || '')}</textarea></label>
      <label class="full">Client emails<input name="recipients" value="${esc((d?.recipients || []).join(', '))}" placeholder="jana@client.de, ops@client.de"></label>
      <label>Password (optional)<input name="password" type="password" autocomplete="new-password" placeholder="${d?.hasPassword ? 'Unchanged' : ''}"></label>
      <label>Expires after (days)<input name="expiresDays" type="number" min="0" value="" placeholder="${d?.expiresAt ? 'Unchanged' : 'Never'}"></label>
      <label>Downloads<select name="dl">${[['always', 'Clients may download'], ['approval', 'After approval'], ['never', 'Watch only']].map(([k, l]) => `<option value="${k}" ${k === (d ? (!d.download ? 'never' : d.downloadAfterApproval ? 'approval' : 'always') : 'always') ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label>Remind if unopened<select name="remindDays">${[['', 'Never'], ['3', 'After 3 days'], ['7', 'After 7 days']].map(([k, l]) => `<option value="${k}" ${String(d?.remindDays ?? '') === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label class="check full"><input type="checkbox" name="watermark" ${d?.watermark ? 'checked' : ''}> Show the client's name and date over the video until they approve</label>` : ''}
    ${withClips ? `<div class="full"><label style="margin-bottom:6px">Clips</label><div id="dlvClips" style="max-height:280px;overflow:auto;border:1px solid var(--line);border-radius:3px;padding:8px 12px">${clipPicker(projectId, picked)}</div></div>
      <label class="full">Note on this version (optional)<input name="note" placeholder="Shorter opener, new music"></label>` : ''}
  </div><p class="err" id="dlgErr"></p><div class="actions"><button class="btn" value="cancel" formnovalidate>Cancel</button><button class="btn primary" value="ok">${esc(submit)}</button></div>`;
  const sel = $('#dlvProject'); if (sel) sel.onchange = () => { $('#dlvClips').innerHTML = clipPicker(sel.value, new Set()); };
  const dlg = $('#dlg'); dlg.showModal();
  return new Promise((done) => { dlg.onclose = () => {
    if (dlg.returnValue !== 'ok') return done(null);
    const fd = new FormData(f), out = Object.fromEntries(fd);
    out.assetIds = fd.getAll('clip'); out.download = fd.get('dl') !== 'never'; out.downloadAfterApproval = fd.get('dl') === 'approval';
    out.watermark = fd.get('watermark') === 'on'; out.remindDays = fd.get('remindDays') ? Number(fd.get('remindDays')) : null;
    done(out);
  }; });
}
function clipPicker(projectId, picked) {
  const shoots = data.shoots.filter((s) => s.projectId === projectId).sort((a, b) => b.startAt.localeCompare(a.startAt));
  if (!shoots.length) return '<p class="dim" style="margin:4px 0">This project has no shoots yet. File footage into it from the library first.</p>';
  return shoots.map((s) => `<p style="margin:8px 0 4px;font-weight:600;font-size:13px">${esc(s.name)} <span class="dim n" style="font-weight:400">${day(s.startAt)}</span></p>`
    + data.assets.filter((a) => a.shootId === s.id).map((a) => `<label class="check"><input type="checkbox" name="clip" value="${esc(a.id)}" ${picked.has(a.id) ? 'checked' : ''}> <span class="n">${esc(a.fileName)}</span> <span class="dim n">${len(a.duration)}${a.rating ? ', ' + '★'.repeat(a.rating) : ''}</span></label>`).join('')).join('');
}

document.addEventListener('click', async (e) => {
  const b = e.target.closest('button'); if (!b) return;
  const d = b.dataset;
  try {
    if (d.newdelivery !== undefined) {
      const projectId = presetProject || editableProjects()[0]?.id;
      const v = await deliveryDialog('New delivery', null, projectId, true, true, 'Create');
      delete b.dataset.newdelivery; presetClips = []; presetProject = null;
      if (!v) return;
      const out = await api('/api/deliveries', { method: 'POST', json: { projectId: v.projectId, title: v.title, message: v.message, recipients: v.recipients,
        password: v.password || undefined, expiresDays: v.expiresDays ? Number(v.expiresDays) : undefined, download: v.download, downloadAfterApproval: v.downloadAfterApproval, watermark: v.watermark, remindDays: v.remindDays, assetIds: v.assetIds, note: v.note } });
      return go('deliveries/' + out.id);
    }
    if (d.newversion) {
      const cur = await api('/api/deliveries/' + d.newversion);
      const v = await deliveryDialog('New version', cur, cur.projectId, false, true, 'Add version');
      if (!v) return;
      await api(`/api/deliveries/${cur.id}/versions`, { method: 'POST', json: { assetIds: v.assetIds, note: v.note } });
      return go('deliveries/' + cur.id);
    }
    if (d.editdelivery) {
      const cur = await api('/api/deliveries/' + d.editdelivery);
      const v = await deliveryDialog('Delivery settings', cur, cur.projectId, true, false, 'Save');
      if (!v) return;
      await api('/api/deliveries/' + cur.id, { method: 'PATCH', json: { title: v.title, message: v.message, recipients: v.recipients, download: v.download, downloadAfterApproval: v.downloadAfterApproval, watermark: v.watermark, remindDays: v.remindDays,
        ...(v.password ? { password: v.password } : {}), ...(v.expiresDays !== '' ? { expiresDays: Number(v.expiresDays) } : {}) } });
      return render();
    }
    if (d.senddelivery) {
      if (!(await ask('Email the client link to the recipients now?'))) return;
      await api(`/api/deliveries/${d.senddelivery}/send`, { method: 'POST' }); return render();
    }
    if (d.deldelivery) { if (!(await ask('Delete this delivery? The client link stops working.'))) return; await api('/api/deliveries/' + d.deldelivery, { method: 'DELETE' }); return go('deliveries'); }
    if (d.copy) { await navigator.clipboard?.writeText(d.copy); b.textContent = 'Copied'; setTimeout(() => { b.textContent = 'Copy client link'; }, 1500); }
  } catch (err) { notice(err.message); }
});

/* ---------- Board: a project's tasks in four columns, drag to move ---------- */
const COLUMNS = [['todo', 'To do'], ['doing', 'Doing'], ['review', 'Review'], ['done', 'Done']];
const teamOf = (projectId) => data.teams.find((t) => t.id === data.projects.find((p) => p.id === projectId)?.teamId);
const memberName = (id) => data.users.find((u) => u.id === id)?.name || teamOf(boardProject)?.members.find((m) => m.userId === id)?.name || '';
let boardProject = '', boardTasks = [];
document.head.insertAdjacentHTML('beforeend', `<style>
.board{display:grid;grid-template-columns:repeat(4,minmax(220px,1fr));gap:14px;overflow-x:auto;align-items:start}
.col{background:var(--subtle);border:1px solid var(--hairline);border-radius:8px;padding:10px;display:flex;flex-direction:column;gap:8px;min-height:120px}.col.over{box-shadow:inset 0 0 0 2px var(--amber)}
.col h2{font-size:13px;display:flex;justify-content:space-between;align-items:center;padding:2px 4px}.col h2 span{color:var(--dim);font-weight:400}
.task{background:var(--surface);border:1px solid var(--line);border-radius:6px;padding:10px 12px;cursor:grab;display:flex;flex-direction:column;gap:6px;font-size:13px}
.task b{font-weight:500;font-size:13px}.task .meta{display:flex;gap:8px;align-items:center;color:var(--dim);font-size:12px}.task.dragging{opacity:.4}
.task .ini{width:22px;height:22px;font-size:10px;margin-left:auto}
@media (max-width:720px){.board{grid-template-columns:repeat(4,minmax(240px,80vw))}}</style>`);

pages.board = async () => {
  const visible = data.projects;
  if (!visible.length) return '<h1>Board</h1><p class="dim">Create a project first; every project has its own board.</p>';
  boardProject = query.get('project') && visible.some((p) => p.id === query.get('project')) ? query.get('project') : boardProject || visible[0].id;
  boardTasks = await api('/api/tasks?projectId=' + boardProject);
  const p = visible.find((x) => x.id === boardProject), edit = canIn(p.teamId, 'work.edit');
  afterRender = () => {
    $('#boardProject').onchange = (e) => go('board?project=' + e.target.value);
    if (edit) dragAndDrop();
  };
  return `<div class="bar"><h1>Board</h1><select id="boardProject" aria-label="Project" style="width:auto;min-width:200px">${options(visible, boardProject)}</select></div>
    <div class="board">${COLUMNS.map(([id, label]) => { const list = boardTasks.filter((t) => t.status === id).sort((a, b) => a.position - b.position);
      return `<section class="col" data-col="${id}"><h2>${label} <span class="n">${list.length}</span></h2>${list.map((t) => card(t, edit)).join('')}
        ${edit ? `<button class="btn ghost" data-newtask="${id}" style="justify-content:flex-start">Add a task</button>` : ''}</section>`; }).join('')}</div>`;
};

function card(t, edit) {
  const who = t.assigneeId ? memberName(t.assigneeId) : '', late = t.dueOn && t.status !== 'done' && t.dueOn < new Date().toISOString().slice(0, 10);
  const clip = t.assetId && data.assets.find((a) => a.id === t.assetId);
  return `<article class="task" data-task="${esc(t.id)}" ${edit ? 'draggable="true"' : ''} tabindex="0">${clip?.hasPoster ? frame(clip) : ''}<b>${esc(t.title)}</b>
    ${t.notes ? `<span class="dim" style="white-space:pre-line">${esc(t.notes.slice(0, 140))}</span>` : ''}
    <span class="meta">${t.dueOn ? `<span class="n ${late ? 'bad' : ''}">${day(t.dueOn)}</span>` : ''}${t.assetId ? `<a href="#/shoots/${esc(t.shootId)}?clip=${esc(t.assetId)}${t.timecode != null ? '&t=' + t.timecode : ''}" draggable="false">Open clip</a>` : ''}
    ${who ? `<span class="ini" title="${esc(who)}">${initials(who)}</span>` : ''}</span></article>`;
}

/** HTML5 drag and drop between and within columns; the new position sits between the neighbours. */
function dragAndDrop() {
  let dragged = null;
  for (const el of document.querySelectorAll('.task')) {
    el.ondragstart = (e) => { dragged = el; el.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; };
    el.ondragend = () => { el.classList.remove('dragging'); document.querySelectorAll('.col').forEach((c) => c.classList.remove('over')); };
  }
  for (const col of document.querySelectorAll('.col')) {
    col.ondragover = (e) => { e.preventDefault(); col.classList.add('over'); };
    col.ondragleave = () => col.classList.remove('over');
    col.ondrop = async (e) => {
      e.preventDefault(); if (!dragged) return;
      const cards = [...col.querySelectorAll('.task')].filter((c) => c !== dragged);
      const after = cards.find((c) => e.clientY < c.getBoundingClientRect().top + c.offsetHeight / 2);
      const pos = (el) => boardTasks.find((t) => t.id === el?.dataset.task)?.position;
      const before = after ? cards[cards.indexOf(after) - 1] : cards[cards.length - 1];
      const a = pos(before), b = pos(after);
      const position = a == null && b == null ? 1 : a == null ? b - 1 : b == null ? a + 1 : (a + b) / 2;
      try { await api('/api/tasks/' + dragged.dataset.task, { method: 'PATCH', json: { status: col.dataset.col, position } }); } catch (err) { notice(err.message); }
      render();
    };
  }
}

async function taskForm(t) {
  const team = teamOf(boardProject), people = [...(team?.members || [])].map((m) => ({ id: m.userId, name: m.name || memberName(m.userId) }));
  return form(t.id ? 'Task' : 'New task', [
    { key: 'title', label: 'Title', value: t.title || '', full: true, required: true },
    { key: 'notes', label: 'Notes', type: 'textarea', value: t.notes || '', full: true },
    { key: 'status', label: 'Column', type: 'select', options: COLUMNS.map(([id, l]) => `<option value="${id}" ${id === t.status ? 'selected' : ''}>${l}</option>`).join('') },
    { key: 'assigneeId', label: 'Who', type: 'select', options: options(people, t.assigneeId, 'Nobody yet') },
    { key: 'dueOn', label: 'Due', type: 'date', value: t.dueOn || '' }], t.id ? 'Save' : 'Add task');
}

document.addEventListener('click', async (e) => {
  const b = e.target.closest('button,article.task'); if (!b) return;
  const d = b.dataset;
  try {
    if (d.newtask) {
      const v = await taskForm({ status: d.newtask }); if (!v) return;
      await api('/api/tasks', { method: 'POST', json: { projectId: boardProject, ...v, assigneeId: v.assigneeId || null, dueOn: v.dueOn || null } }); return render();
    }
    if (d.task && !e.target.closest('a')) {
      const t = boardTasks.find((x) => x.id === d.task); if (!t) return;
      const p = data.projects.find((x) => x.id === t.projectId);
      if (!(canIn(p?.teamId, 'work.edit'))) return;
      const v = await taskForm(t);
      if (v) { await api('/api/tasks/' + t.id, { method: 'PATCH', json: { ...v, assigneeId: v.assigneeId || null, dueOn: v.dueOn || null } }); return render(); }
      return;
    }
    if (d.maketask) {
      const c = current?.comments.find((x) => x.id === d.maketask); if (!c) return;
      await api('/api/tasks', { method: 'POST', json: { assetId: current.clip.id, title: c.body.slice(0, 200), timecode: c.timecode } });
      b.textContent = 'Task made'; b.disabled = true;
    }
  } catch (err) { notice(err.message); }
});

/* ---------- Schedule: shoot days on a month calendar, call sheets ---------- */
document.head.insertAdjacentHTML('beforeend', `<style>
.cal{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));border:1px solid var(--line);border-radius:8px;overflow:hidden;background:var(--line);gap:1px}
.cal .h{background:var(--subtle);padding:8px 10px;font-size:12px;color:var(--dim)}.cal .d{background:var(--surface);min-height:112px;padding:8px;display:flex;flex-direction:column;gap:4px}
.cal .d.out{background:var(--subtle);color:var(--dim)}.cal .d.today .num{background:var(--ink);color:#fff;border-radius:11px;width:22px;height:22px;display:grid;place-items:center}
.cal .num{font-size:12px;font-variant-numeric:tabular-nums}.cal a{display:block;padding:3px 6px;border-radius:4px;background:#e3f7fd;font-size:12px;text-decoration:none;color:var(--text);border-left:3px solid var(--input)}
.cal a{border-left-color:#3be0ff}.cal a.warn{border-left-color:var(--alert)}
.callsheet{background:var(--sheet);border:1px solid var(--hairline);border-radius:var(--radius-lg);padding:32px;display:flex;flex-direction:column;gap:24px}
.facts{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:16px}.facts div{display:flex;flex-direction:column;gap:2px}.facts span{font-size:12px;color:var(--dim)}.facts b{font-size:17px;font-weight:600}
.callsheet h2{font-size:16px;margin:0 0 8px}
@media print{.rail,.top,.back,.noprint,.find{display:none!important}.shell,.sheet{display:block}main{padding:0;max-width:none}.callsheet{border:0;padding:0}body{background:#fff}}
@media (max-width:720px){.cal{grid-template-columns:1fr}.cal .h,.cal .d.out:not(:has(a)){display:none}.cal .d{min-height:0}}</style>`);
const dayLong = (d) => new Date(d + 'T12:00:00').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const ymd = (dt) => `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
const editableProject = (id) => { const p = data.projects.find((x) => x.id === id); return !!p && (canIn(p.teamId, 'work.edit')); };

pages.schedule = async () => (sub ? callSheet(sub) : calendar());

async function calendar() {
  const m = /^\d{4}-\d{2}$/.test(query.get('month') || '') ? query.get('month') : ymd(new Date()).slice(0, 7);
  const first = new Date(m + '-01T12:00:00'), start = new Date(first); start.setDate(1 - ((first.getDay() + 6) % 7));
  const cells = Array.from({ length: 42 }, (_, i) => { const d = new Date(start); d.setDate(start.getDate() + i); return d; });
  const days = await api(`/api/schedule?from=${ymd(cells[0])}&to=${ymd(cells[41])}`);
  const shift = (n) => { const d = new Date(first); d.setMonth(d.getMonth() + n); return ymd(d).slice(0, 7); };
  const today = ymd(new Date());
  return `<div class="bar"><h1>${first.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}</h1>
      <button class="btn" data-page="schedule?month=${shift(-1)}" aria-label="Previous month">‹</button><button class="btn" data-page="schedule?month=${today.slice(0, 7)}">Today</button><button class="btn" data-page="schedule?month=${shift(1)}" aria-label="Next month">›</button>
      ${editableProjects().length ? '<button class="btn primary" data-newday="">Plan shoot day</button>' : ''}</div>
    <div class="cal">${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => `<div class="h">${d}</div>`).join('')}
    ${cells.map((c) => { const k = ymd(c), here = days.filter((d) => d.date === k);
      return `<div class="d ${k.slice(0, 7) !== m ? 'out' : ''} ${k === today ? 'today' : ''}"><span class="num">${c.getDate()}</span>${here.map((d) => `<a href="#/schedule/${esc(d.id)}" class="${d.conflicts.length ? 'warn' : ''}" title="${esc(d.conflicts.join('\n'))}"><b style="font-weight:600">${esc(d.title)}</b><br><span class="dim n">${d.callTime ? 'Call ' + esc(d.callTime) + ', ' : ''}${name('projects', d.projectId)}</span></a>`).join('')}</div>`; }).join('')}</div>
    <p class="dim" style="font-size:13px">A red edge means someone or some gear is booked on two shoot days at once.</p>`;
}

async function callSheet(id) {
  let d;
  try { d = await api('/api/schedule/' + id); } catch (e) { return `<a class="back" href="#/schedule">‹ Schedule</a><p class="dim">${esc(e.message)}</p>`; }
  const edit = editableProject(d.projectId);
  afterRender = () => {
    for (const el of document.querySelectorAll('[data-shotdone],[data-packed]')) el.onchange = async () => {
      const list = el.dataset.shotdone !== undefined ? 'shots' : 'gear', i = Number(el.dataset.shotdone ?? el.dataset.packed);
      d[list][i][list === 'shots' ? 'done' : 'packed'] = el.checked;
      try { await api('/api/schedule/' + d.id, { method: 'PATCH', json: { [list]: d[list] } }); } catch (err) { notice(err.message); }
    };
  };
  return `<a class="back" href="#/schedule?month=${esc(d.date.slice(0, 7))}">‹ Schedule</a>
    <div class="bar noprint"><span style="flex:1"></span><button class="btn" onclick="print()">Print</button>
      ${edit ? `<button class="btn" data-editday="${esc(d.id)}">Edit</button><button class="btn primary" data-sendday="${esc(d.id)}">${d.sentAt ? 'Email crew again' : 'Email to crew'}</button><button class="btn ghost danger" data-delday="${esc(d.id)}">Delete</button>` : ''}</div>
    <article class="callsheet"><div><p class="dim" style="margin:0">${name('projects', d.projectId)}${d.sentAt ? `, sent ${when(d.sentAt)}` : ''}</p><h1>${esc(d.title)}</h1><p style="margin:4px 0 0;font-size:17px">${dayLong(d.date)}</p></div>
      ${d.conflicts.length ? `<p class="note" style="margin:0">${d.conflicts.map(esc).join('<br>')}</p>` : ''}
      <div class="facts"><div><span>Crew call</span><b class="n">${esc(d.callTime || 'Not set')}</b></div><div><span>Wrap</span><b class="n">${esc(d.wrapTime || 'Open')}</b></div>
        <div><span>Location</span><b>${esc(d.location || 'Not set')}</b>${d.address ? `<span>${esc(d.address)}</span>` : ''}</div></div>
      ${d.notes ? `<div><h2>Notes</h2><p style="margin:0;white-space:pre-line">${esc(d.notes)}</p></div>` : ''}
      <div><h2>Shot list</h2>${d.shots.length ? `<div class="wrap"><table><tr><th></th><th>#</th><th>Shot</th><th>Camera</th><th>Lens and settings</th><th>Time</th></tr>
        ${d.shots.map((s, i) => `<tr><td><input type="checkbox" aria-label="Shot ${i + 1} done" data-shotdone="${i}" ${s.done ? 'checked' : ''} ${edit ? '' : 'disabled'} style="width:16px;height:16px"></td><td class="n dim">${i + 1}</td>
          <td><span style="font-weight:600">${esc(s.shot)}</span>${s.notes ? `<div class="sub">${esc(s.notes)}</div>` : ''}</td><td>${esc(s.camera || '')}</td><td>${esc(s.lens || '')}</td><td class="n">${esc(s.time || '')}</td></tr>`).join('')}</table></div>` : '<p class="dim" style="margin:0">No shots planned yet.</p>'}</div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:24px">
        <div><h2>Crew</h2>${d.crew.length ? `<table>${d.crew.map((c) => `<tr><td style="font-weight:600">${esc(c.name)}</td><td>${esc(c.role)}</td><td class="n r">${esc(c.call || d.callTime || '')}</td></tr>`).join('')}</table>` : '<p class="dim" style="margin:0">Nobody yet.</p>'}</div>
        <div><h2>Gear</h2>${d.gear.length ? d.gear.map((g, i) => `<label class="check"><input type="checkbox" data-packed="${i}" ${g.packed ? 'checked' : ''} ${edit ? '' : 'disabled'}> ${esc(g.item)}${g.who ? ` <span class="dim">${esc(g.who)}</span>` : ''}</label>`).join('') : '<p class="dim" style="margin:0">No gear listed.</p>'}</div></div>
    </article>`;
}

/** Plan or edit a shoot day. Lists are one per line: "Name | role | 07:30", "Item | who", "Shot | camera | lens | 10:30". */
async function dayForm(d) {
  const lines = (list, keys) => (list || []).map((x) => keys.map((k) => x[k] ?? '').join(' | ').replace(/( \| )+$/, '')).join('\n');
  const v = await form(d.id ? 'Edit shoot day' : 'Plan shoot day', [
    ...(d.id ? [] : [{ key: 'projectId', label: 'Project', type: 'select', options: options(editableProjects(), d.projectId), full: true }]),
    { key: 'title', label: 'Title', value: d.title || '', full: true, required: true },
    { key: 'date', label: 'Date', type: 'date', value: d.date || '', required: true },
    { key: 'location', label: 'Location', value: d.location || '' },
    { key: 'callTime', label: 'Crew call', type: 'time', value: d.callTime || '' },
    { key: 'wrapTime', label: 'Wrap', type: 'time', value: d.wrapTime || '' },
    { key: 'address', label: 'Address', value: d.address || '', full: true },
    { key: 'crew', label: 'Crew, one per line: Name | role | 07:30', type: 'textarea', value: lines(d.crew, ['name', 'role', 'call']), full: true },
    { key: 'shots', label: 'Shot list, one per line: Shot | camera | lens | 10:30', type: 'textarea', value: lines(d.shots, ['shot', 'camera', 'lens', 'time']), full: true },
    { key: 'gear', label: 'Gear, one per line: Item | who brings it', type: 'textarea', value: lines(d.gear, ['item', 'who']), full: true },
    { key: 'notes', label: 'Notes (parking, permits, weather)', type: 'textarea', value: d.notes || '', full: true }], d.id ? 'Save' : 'Plan');
  if (!v) return null;
  const split = (txt) => String(txt || '').split('\n').map((l) => l.split('|').map((x) => x.trim())).filter((p) => p[0]);
  const users = [...new Map(data.teams.flatMap((t) => t.members).map((m) => [m.name?.toLowerCase(), m.userId])).entries()];
  const userId = (n) => users.find(([k]) => k === n.toLowerCase())?.[1] ?? null;
  const keep = (list, i, k) => (list || [])[i]?.[k];
  return { ...v,
    crew: split(v.crew).map(([name, role, call]) => ({ name, role: role || '', call: call || null, userId: userId(name) })),
    shots: split(v.shots).map(([shot, camera, lens, time], i) => ({ shot, camera: camera || null, lens: lens || null, time: time || null, done: !!keep(d.shots, i, 'done') })),
    gear: split(v.gear).map(([item, who], i) => ({ item, who: who || null, packed: !!keep(d.gear, i, 'packed') })),
    callTime: v.callTime || null, wrapTime: v.wrapTime || null };
}

document.addEventListener('click', async (e) => {
  const b = e.target.closest('button'); if (!b) return;
  const d = b.dataset;
  try {
    if (d.newday !== undefined) { const v = await dayForm({ projectId: editableProjects()[0]?.id }); if (!v) return; const out = await api('/api/schedule', { method: 'POST', json: v }); return go('schedule/' + out.id); }
    if (d.editday) { const cur = await api('/api/schedule/' + d.editday); const v = await dayForm(cur); if (!v) return; await api('/api/schedule/' + cur.id, { method: 'PATCH', json: v }); return render(); }
    if (d.sendday) { if (!(await ask('Email this call sheet to the crew members with a Hangar account?'))) return; const r = await api(`/api/schedule/${d.sendday}/send`, { method: 'POST' }); notice(`${r.sentTo} ${r.sentTo === 1 ? 'person gets' : 'people get'} the call sheet by email.`, 'Call sheet sent'); return render(); }
    if (d.delday) { if (!(await ask('Delete this shoot day and its call sheet?'))) return; await api('/api/schedule/' + d.delday, { method: 'DELETE' }); return go('schedule'); }
  } catch (err) { notice(err.message); }
});

render();

/* Account: personal notification settings. */
document.addEventListener('submit', async (e) => {
  if (e.target.id !== 'notifyForm') return;
  e.preventDefault();
  const f = new FormData(e.target), msg = $('#notifyMsg');
  try {
    await api('/api/me/notifications', { method: 'PATCH', json: { email: [...f.getAll('email'), ...[...e.target.querySelectorAll('input[name=email]:disabled:checked')].map((x) => x.value)], digest: f.getAll('digest'), digestAt: f.get('digestAt') || '08:00',
      quietFrom: f.get('quietFrom') || null, quietTo: f.get('quietTo') || null } });
    msg.textContent = 'Saved.';
  } catch (err) { msg.textContent = err.message; }
});

/* Account: two-factor setup (secret + link, confirm with a first code, show backup codes once) and turning it off. */
document.addEventListener('click', async (e) => {
  if (e.target.id !== 'tfSetup') return;
  const r = await api('/api/me/2fa/setup', { method: 'POST' });
  $('#tfBox').innerHTML = `<p class="lede" style="margin:4px 0 12px">Add Hangar to your authenticator app: <a href="${esc(r.url)}">open it on this device</a>, or type the key below. Then enter the code it shows.</p>
    <p class="n" style="font-size:17px;letter-spacing:.08em;word-break:break-all;margin:0 0 16px;user-select:all">${esc(r.secret.replace(/(.{4})/g, '$1 ').trim())}</p>
    <form id="tfOn" style="display:flex;gap:8px;align-items:flex-end"><label style="width:200px">Code<input name="code" inputmode="numeric" autocomplete="one-time-code" required></label><button class="btn primary">Turn on</button></form><p class="err" id="tfErr"></p>`;
  $('#tfOn [name=code]').focus();
});
document.addEventListener('submit', async (e) => {
  const id = e.target.id; if (id !== 'tfOn' && id !== 'tfOff') return;
  e.preventDefault();
  try {
    const f = Object.fromEntries(new FormData(e.target));
    if (id === 'tfOff') { await api('/api/me/2fa/disable', { method: 'POST', json: f }); return render(); }
    const r = await api('/api/me/2fa/enable', { method: 'POST', json: f });
    $('#tfBox').innerHTML = `<p class="note" style="max-width:none">Two-factor sign-in is on. Keep these backup codes somewhere safe; each works once if your phone isn't at hand. They won't be shown again.</p>
      <p class="n" style="columns:2;font-size:15px;line-height:1.9;margin:0 0 12px;user-select:all">${r.backupCodes.map(esc).join('<br>')}</p><button class="btn" data-page="account">Done</button>`;
  } catch (err) { $('#tfErr').textContent = err.message; }
});

/* Passkeys: add one on Account, sign in with one (the browser picks the person's own). Uses the browser's JSON helpers, no library. */
document.addEventListener('click', async (e) => {
  const b = e.target.closest('button'); if (!b) return;
  try {
    if (b.id === 'addPasskey') {
      const options = await api('/api/me/passkeys/options', { method: 'POST' });
      const cred = await navigator.credentials.create({ publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(options) });
      const name = await askText('Name this passkey', /Mac/.test(navigator.platform) ? 'Mac' : /iPhone|iPad/.test(navigator.userAgent) ? 'iPhone' : 'This device');
      await api('/api/me/passkeys', { method: 'POST', json: { response: cred.toJSON(), name } });
      return render();
    }
    if (b.dataset.delpasskey) { if (await ask('Remove this passkey? You can still sign in with your password.')) await api('/api/me/passkeys/' + b.dataset.delpasskey, { method: 'DELETE' }); return render(); }
    if (b.id === 'passkeyLogin') {
      const { ticket, options } = await api('/api/passkeys/login/options', { method: 'POST' });
      const cred = await navigator.credentials.get({ publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(options) });
      const r = await api('/api/passkeys/login', { method: 'POST', json: { ticket, response: cred.toJSON(), device: 'Web admin' } });
      token = r.token; localStorage.setItem('hangar.token', token); await load(); render();
    }
  } catch (err) {
    if (err.name === 'NotAllowedError' || err.name === 'AbortError') return; // the person cancelled the browser sheet
    const el = $('#pkErr') || $('#loginErr'); if (el) el.textContent = err.message;
  }
});

/* Audit log (admins): who changed what. Routes read as sentences where we know them. */
const AUDIT = [[/^POST \/api\/clients\/:id\/portal-link$/, 'emailed a portal link'], [/^POST \/api\/roles$/, 'made a role'], [/^PATCH \/api\/roles\/:id$/, 'changed a role'], [/^DELETE \/api\/roles\/:id$/, 'deleted a role'],
  [/^POST \/api\/me\/tokens$/, 'made an assistant token'], [/^POST \/api\/admin\/jobs/, 'retried imports'], [/^DELETE \/api\/admin\/jobs$/, 'cleared the import list'],
  [/^PATCH \/api\/admin\/settings$/, 'changed settings'], [/^POST \/api\/users$/, 'added a person'], [/^PATCH \/api\/users\/:id$/, 'changed a person'], [/^DELETE \/api\/users\/:id$/, 'deleted a person'],
  [/^(POST|PATCH|DELETE) \/api\/teams/, 'changed a team'], [/^DELETE \/api\/shoots\/:id$/, 'moved a shoot to the Trash'], [/^PATCH \/api\/shoots\/:id$/, 'changed a shoot'],
  [/^POST \/api\/trash\/:id\/restore$/, 'restored from the Trash'], [/^DELETE \/api\/trash\/:id$/, 'deleted from the Trash for good'], [/^POST \/api\/shares/, 'made a share link'],
  [/^(POST|PATCH|DELETE) \/api\/deliveries/, 'changed a delivery'], [/^(POST|PATCH|DELETE) \/api\/projects/, 'changed a project'], [/^(POST|PATCH|DELETE) \/api\/clients/, 'changed a client'],
  [/^(POST|PATCH|DELETE) \/api\/tasks/, 'changed a task'], [/^(POST|PATCH|DELETE) \/api\/schedule/, 'changed a shoot day'], [/^POST \/api\/me\/2fa\/enable$/, 'turned on two-factor sign-in'],
  [/^POST \/api\/me\/2fa\/disable$/, 'turned off two-factor sign-in'], [/passkeys/, 'changed their passkeys'], [/^PATCH \/api\/me$/, 'changed their account'], [/^DELETE \/api\/devices/, 'signed out a device'],
  [/^Signed in$/, 'signed in'], [/^Sign-in failed$/, 'failed to sign in']];
pages.audit = async () => {
  const who = query.get('who') || '', r = await api('/api/admin/audit' + (who ? '?userId=' + encodeURIComponent(who) : ''));
  const say = (a) => AUDIT.find(([re]) => re.test(a))?.[1] || a;
  afterRender = () => { $('#auditWho').onchange = (e) => go('audit' + (e.target.value ? '?who=' + e.target.value : '')); };
  return `<div class="bar"><h1>Audit log</h1><select id="auditWho" aria-label="Person" style="width:auto;min-width:200px">${options(data.users, who, 'Everyone')}</select></div>
    <p class="lede">Every change and sign-in, newest first. Request contents are never stored, only what was touched.</p>
    ${r.items.length ? `<div class="wrap"><table><tr><th>When</th><th>Who</th><th>What</th><th>Item</th><th>From</th></tr>${r.items.map((i) => `<tr><td class="n" style="white-space:nowrap;font-size:13px;color:var(--body)">${when(i.at)}</td>
      <td style="font-weight:500">${esc(i.actor)}</td><td>${esc(say(i.action))}<div class="sub">${esc(i.action)}</div></td><td class="n" style="font-size:12px;color:var(--dim)">${esc(i.target || '')}</td><td class="n" style="font-size:12px;color:var(--dim)">${esc(i.ip || '')}</td></tr>`).join('')}</table></div>`
    : '<p class="dim">Nothing recorded yet.</p>'}`;
};

/* ---------- Project overview and client page ---------- */
const PIPE = ['planning', 'shooting', 'editing', 'review', 'delivered', 'archived'];
const listProjects = pages.projects, listClients = pages.clients;
pages.projects = () => (sub ? projectPage(sub) : listProjects());
pages.clients = () => (sub ? clientPage(sub) : listClients());

async function projectPage(id) {
  const p = data.projects.find((x) => x.id === id);
  if (!p) return '<a class="back" href="#/projects">‹ Projects</a><p class="dim">This project is gone, or you can\'t see it.</p>';
  const today = new Date().toISOString().slice(0, 10);
  const [dels, tasks, days, feed] = await Promise.all([api('/api/deliveries?projectId=' + id), api('/api/tasks?projectId=' + id),
    api(`/api/schedule?projectId=${id}&from=${today}`), api('/api/activity?limit=8&projectId=' + id)]);
  const c = data.clients.find((x) => x.id === p.clientId), team = data.teams.find((t) => t.id === p.teamId), edit = canIn(p.teamId, 'projects.manage');
  const shoots = data.shoots.filter((s) => s.projectId === id).sort((a, b) => b.startAt.localeCompare(a.startAt));
  const open = tasks.filter((t) => t.status !== 'done');
  return `<a class="back" href="#/projects">‹ Projects</a>
    <div class="bar"><div style="flex:1;min-width:0"><p class="dim" style="margin:0 0 4px">${c ? `<a href="#/clients/${esc(c.id)}">${esc(c.name)}</a>, ` : ''}team ${esc(team?.name || '')}</p><h1>${esc(p.name)}</h1></div>
      ${edit ? `<button class="btn" data-project="${esc(p.id)}">Edit</button>` : ''}${editableProjects().some((x) => x.id === id) ? `<button class="btn primary" data-newdelivery="" data-preproject="${esc(id)}">New delivery</button>` : ''}</div>
    <span class="seg" role="group" aria-label="Status" style="margin-bottom:24px">${PIPE.map((st) => `<button ${edit ? `data-setstatus="${st}"` : 'disabled'} aria-pressed="${st === p.status}">${cap(st)}</button>`).join('')}</span>
    <div class="stat"><div><b>${shoots.length}</b><span>shoots</span></div><div><b>${bytes(p.size)}</b><span>footage</span></div>
      <div><b>${dels.filter((d) => d.status !== 'approved').length}</b><span>open deliveries</span></div><div><b>${open.length}</b><span>open tasks</span></div>${p.dueOn ? `<div><b class="n">${day(p.dueOn)}</b><span>due</span></div>` : ''}</div>
    <div class="shoot"><section>
      <h2 class="month">Deliveries<span class="n">${dels.length}</span></h2>${dels.length ? `<div class="rows">${dels.map((d) => `<div><span class="grow"><a href="#/deliveries/${esc(d.id)}" style="font-weight:600;text-decoration:none">${esc(d.title)}</a><span class="sub n">Version ${d.versions[d.versions.length - 1].number}${d.sentAt ? ', sent ' + day(d.sentAt) : ', not sent'}</span></span>${statusText(d)}</div>`).join('')}</div>` : '<p class="dim">No deliveries yet.</p>'}
      <h2 class="month">Shoots<span class="n">${shoots.length}</span></h2>${shoots.length ? `<div class="cards">${shoots.map((s) => `<a class="card" href="#/shoots/${esc(s.id)}">${frame(poster(s.id), `<span class="len n">${len(s.runtime)}</span>`)}<span><b>${esc(s.name)}</b><span class="sub n">${day(s.startAt)}, ${s.assetCount} clips</span></span></a>`).join('')}</div>` : '<p class="dim">File shoots into this project from the Library.</p>'}
    </section><aside>
      ${c ? `<div class="panel"><h2>Client</h2><dl class="kv"><dt>Company</dt><dd><a href="#/clients/${esc(c.id)}">${esc(c.name)}</a></dd>${c.contact ? `<dt>Contact</dt><dd>${esc(c.contact)}</dd>` : ''}${c.email ? `<dt>Email</dt><dd><a href="mailto:${esc(c.email)}">${esc(c.email)}</a></dd>` : ''}${c.phone ? `<dt>Phone</dt><dd class="n">${esc(c.phone)}</dd>` : ''}</dl></div>` : ''}
      <div class="panel"><h2>Crew</h2>${(team?.members || []).map((m) => `<div style="display:flex;align-items:center;gap:10px"><span class="ini">${initials(m.name)}</span><span style="flex:1">${esc(m.name)}</span><span class="dim" style="font-size:13px">${cap(m.role)}</span></div>`).join('') || '<p class="dim" style="margin:0">Nobody on this team yet.</p>'}</div>
      <div class="panel"><h2>Coming up</h2>${days.length || open.length ? [...days.slice(0, 3).map((d) => `<a href="#/schedule/${esc(d.id)}" style="text-decoration:none"><b>${esc(d.title)}</b><span class="sub n" style="display:block">${day(d.date)}${d.callTime ? ', call ' + esc(d.callTime) : ''}</span></a>`),
        ...open.filter((t) => t.dueOn).sort((a, b) => a.dueOn.localeCompare(b.dueOn)).slice(0, 3).map((t) => `<a href="#/board?project=${esc(id)}" style="text-decoration:none"><b>${esc(t.title)}</b><span class="sub n" style="display:block">Task, due ${day(t.dueOn)}</span></a>`)].join('') : '<p class="dim" style="margin:0">Nothing planned.</p>'}</div>
      <div class="panel"><h2>Recent activity</h2>${feed.items.length ? `<div class="feed">${feed.items.map((i) => `<a href="${esc(i.link)}"><time class="n">${day(i.createdAt).replace(/ \d{4}$/, '')}</time><span style="font-size:13px">${esc(i.text)}</span></a>`).join('')}</div>` : '<p class="dim" style="margin:0">Nothing yet.</p>'}</div>
    </aside></div>`;
}

function clientPage(id) {
  const c = data.clients.find((x) => x.id === id);
  if (!c) return '<a class="back" href="#/clients">‹ Clients</a><p class="dim">This client is gone, or you can\'t see it.</p>';
  const projects = data.projects.filter((p) => p.clientId === id), edit = c.teamId ? canIn(c.teamId, 'clients.manage') : isAdmin();
  return `<a class="back" href="#/clients">‹ Clients</a><div class="bar"><h1>${esc(c.name)}</h1>${edit ? `<button class="btn" data-client="${esc(c.id)}">Edit</button>` : ''}</div>
    <div class="shoot"><section><h2 class="month">Projects<span class="n">${projects.length}</span></h2>
      ${projects.length ? `<div class="wrap"><table><tr><th>Project</th><th>Status</th><th>Due</th><th class="r">Shoots</th><th class="r">Footage</th></tr>${projects.map((p) => `<tr><td style="font-weight:600"><a href="#/projects/${esc(p.id)}" style="text-decoration:none">${esc(p.name)}</a></td><td>${cap(p.status)}</td><td class="n">${day(p.dueOn)}</td><td class="n r">${p.shootCount}</td><td class="n r">${bytes(p.size)}</td></tr>`).join('')}</table></div>` : '<p class="dim">No projects for this client yet.</p>'}
    </section><aside><div class="panel"><h2>Contact</h2><dl class="kv">${c.contact ? `<dt>Name</dt><dd>${esc(c.contact)}</dd>` : ''}${c.email ? `<dt>Email</dt><dd><a href="mailto:${esc(c.email)}">${esc(c.email)}</a></dd>` : ''}${c.phone ? `<dt>Phone</dt><dd class="n">${esc(c.phone)}</dd>` : ''}<dt>Team</dt><dd>${c.teamId ? name('teams', c.teamId) : 'All teams'}</dd></dl></div>
      <div class="panel"><h2>Client portal</h2><p class="dim" style="margin:0;font-size:13px">The contact signs in with a magic link at <span class="n">${esc(location.origin)}/p</span> and sees every delivery for this client in one place.</p>
        ${edit ? `<label class="check"><input type="checkbox" data-portal="${esc(c.id)}" ${c.portal ? 'checked' : ''} ${c.email ? '' : 'disabled'}> ${c.email ? 'Portal access for ' + esc(c.email) : 'Add an email address to turn it on'}</label>
          ${c.portal && c.email ? `<button class="btn" data-portallink="${esc(c.id)}">Email a sign-in link</button>` : ''}` : `<p style="margin:0">${c.portal ? 'On' : 'Off'}</p>`}</div>
      <div class="panel"><h2>Internal notes</h2><p class="dim" style="margin:0;font-size:12px">Only your team sees these.</p><p style="margin:0;white-space:pre-line">${c.notes ? esc(c.notes) : '<span class="dim">None yet.</span>'}</p></div></aside></div>`;
}

document.addEventListener('click', async (e) => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.setstatus) return act(() => api('/api/projects/' + sub, { method: 'PATCH', json: { status: b.dataset.setstatus } }));
  if (b.dataset.preproject) presetProject = b.dataset.preproject;
}, true);
