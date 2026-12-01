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
