/* Hangar web app: footage library, shoot page with proxy player, ratings and frame-accurate comments, search and
 * activity. Loaded after the inline script in admin.html and shares its globals (api, data, pages, render, go…). */
'use strict';
document.head.insertAdjacentHTML('beforeend', `<style>
.find{margin-left:8px}.find input{height:34px;width:220px;border-radius:8px;background:var(--fill);border-color:transparent}
.find input:focus{background:var(--surface)}
.badge{display:inline-grid;place-items:center;min-width:18px;height:18px;padding:0 5px;margin-left:6px;border-radius:9px;background:var(--amber);color:var(--text);font-size:11px;font-weight:600}
.seg{display:inline-flex;padding:2px;border-radius:8px;background:var(--fill)}.seg button{height:30px;border:0;background:none;padding:0 12px;border-radius:6px;font:inherit;font-size:13px;color:var(--body);cursor:pointer}
.seg button[aria-pressed=true]{background:var(--surface);color:var(--text);font-weight:600;box-shadow:0 0 0 1px var(--line)}
.month{margin:28px 0 12px;font-size:15px;font-weight:600}.month:first-of-type{margin-top:0}
.cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:24px 16px}
.card{display:flex;flex-direction:column;gap:8px;text-decoration:none;color:inherit}
.frame{position:relative;aspect-ratio:16/9;border-radius:10px;overflow:hidden;background:#2A2A28}.frame img{width:100%;height:100%;object-fit:cover;display:block}
.frame .len{position:absolute;right:6px;bottom:6px;padding:1px 6px;border-radius:5px;background:rgba(0,0,0,.66);color:#fff;font-size:11px}
.card:hover .frame{box-shadow:0 0 0 2px var(--amber)}.card b{font-weight:600;display:block}.card .sub{margin:2px 0 0;display:block}
nav{overflow-x:auto;scrollbar-width:none}nav::-webkit-scrollbar{display:none}
.shoot{display:grid;grid-template-columns:minmax(0,1fr) 360px;gap:28px;align-items:start}
.back{display:inline-block;margin-bottom:12px;color:var(--dim);text-decoration:none;font-size:13px}.back:hover{color:var(--text)}
.player{background:#111110;border-radius:12px;overflow:hidden}.player video{display:block;width:100%;aspect-ratio:16/9;background:#000}
.track{position:relative;height:22px;margin:0 12px 10px;border-radius:4px;background:#2A2A28;cursor:pointer}
.track i{position:absolute;top:4px;width:6px;height:14px;margin-left:-3px;border-radius:2px;background:var(--amber)}.track .ph{position:absolute;top:0;bottom:0;width:2px;background:#fff}
.pbar{display:flex;align-items:center;gap:12px;padding:8px 12px;color:#E6E6E3;font-size:13px}.pbar .n{font-size:13px}
.roll{margin:24px 0 10px;font-size:13px;font-weight:600}.roll span{font-weight:400;color:var(--dim)}
.strip{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:12px}
.strip a{display:flex;flex-direction:column;gap:4px;min-width:0;text-decoration:none;color:inherit;font-size:12px}
.strip a>span:not(.frame){overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.strip a[aria-current=true] .frame{box-shadow:0 0 0 2px var(--amber)}
.panel{background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:16px;display:flex;flex-direction:column;gap:12px}
.panel+.panel{margin-top:16px}.panel h2{font-size:15px}
dl.kv{display:grid;grid-template-columns:auto 1fr;gap:6px 12px;margin:0;font-size:13px}dl.kv dt{color:var(--dim)}dl.kv dd{margin:0;text-align:right}
.rate{display:flex;gap:2px}.rate button{width:28px;height:28px;border:0;background:none;font-size:18px;cursor:pointer;color:var(--input);padding:0}.rate button.on{color:var(--amber)}
.comment{display:flex;flex-direction:column;gap:4px;padding:10px 0;border-top:1px solid var(--row)}.comment:first-child{border-top:0}
.comment.reply{margin-left:16px}.comment.done .body{color:var(--dim)}
.comment header{display:flex;align-items:center;gap:8px;min-height:0;padding:0;background:none;border:0;font-size:13px}
.comment header b{font-weight:600}.comment .tools{display:flex;gap:2px}.comment .tools button{height:26px;padding:0 8px;font-size:12px}
.tc{border:0;background:var(--fill);border-radius:5px;padding:1px 6px;font:inherit;font-size:12px;cursor:pointer;color:var(--text)}
.mention{font-weight:600}
.compose{display:flex;flex-direction:column;gap:8px}.compose textarea{min-height:64px}.compose .row{display:flex;align-items:center;gap:8px}
.feed{display:flex;flex-direction:column}.feed a{display:flex;gap:16px;padding:12px 0;border-bottom:1px solid var(--row);text-decoration:none;color:inherit}
.feed a:hover{background:var(--fill)}.feed time{width:56px;flex:none;color:var(--dim);font-size:13px}
.results h2{margin:28px 0 12px}
@media (max-width:1000px){.shoot{grid-template-columns:minmax(0,1fr)}.find input{width:160px}}
@media (max-width:720px){.find{order:2;flex:1}.find input{width:100%}.bar>div:first-child{flex:1 1 100%}.bar h1{font-size:24px}}
</style>`);

const media = (id, kind) => `/api/assets/${id}/${kind}?token=${encodeURIComponent(token)}`;
const clock = (s) => { s = Math.max(0, s || 0); const m = Math.floor(s / 60), r = s - m * 60; return `${m}:${r.toFixed(1).padStart(4, '0')}`; };
const len = (s) => { s = Math.round(s || 0); return s >= 3600 ? `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min` : s >= 60 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : `0:${String(s).padStart(2, '0')}`; };
const camName = (a) => `${a.camera.make} ${a.camera.model}`.trim() || 'Unknown camera';
const poster = (shootId) => data.assets.find((a) => a.shootId === shootId && a.hasPoster);
const frame = (a, extra = '') => `<span class="frame">${a?.hasPoster ? `<img loading="lazy" src="${media(a.id, 'poster.jpg')}" alt="">` : ''}${extra}</span>`;
const canEdit = (s) => isAdmin() || (!s.projectId ? s.createdBy === me.user.id : ['manager', 'editor'].includes(myRole(data.projects.find((p) => p.id === s.projectId)?.teamId)));
const withMentions = (text) => esc(text).replace(/@([\p{L}][\p{L}\p{N}._-]*(?:@[\w.-]+)?)/gu, '<span class="mention">@$1</span>');
const tableView = pages.shoots;

/* ---------- Library ---------- */
pages.shoots = () => (sub ? shootPage(sub) : library());

function library() {
  const view = localStorage.getItem('hangar.view') || 'grid', filter = query.get('project') || '';
  const toggle = `<div class="bar"><h1>Library</h1>
    <select id="libProject" aria-label="Show" style="width:auto;min-width:180px">${options([{ id: 'inbox', name: 'Inbox' }, ...data.projects], filter, 'All footage')}</select>
    <span class="seg" role="group" aria-label="View"><button data-view="grid" aria-pressed="${view === 'grid'}">Grid</button><button data-view="list" aria-pressed="${view === 'list'}">List</button></span></div>`;
  afterRender = () => { $('#libProject').onchange = (e) => go('shoots' + (e.target.value ? '?project=' + e.target.value : '')); };
  if (view === 'list') return toggle + tableView().replace(/<div class="bar"><h1>Shoots<\/h1>/, '<div class="bar"><h2>Shoots</h2>');
  let rows = [...data.shoots].sort((a, b) => b.startAt.localeCompare(a.startAt));
  if (filter === 'inbox') rows = rows.filter((s) => !s.projectId); else if (filter) rows = rows.filter((s) => s.projectId === filter);
  if (!rows.length) return toggle + `<p class="dim">No footage here yet. Upload from the Mac or iPhone app, or drop card dumps into the ingest folder.</p>`;
  const months = new Map();
  for (const s of rows) { const k = new Date(s.startAt).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }); months.set(k, [...(months.get(k) || []), s]); }
  return toggle + [...months].map(([m, list]) => `<h2 class="month">${esc(m)}</h2><div class="cards">${list.map((s) => `<a class="card" href="#/shoots/${esc(s.id)}">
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
    <a class="btn" style="display:inline-flex;align-items:center;justify-content:center;text-decoration:none" href="${media(a.id, 'original')}">Download original</a>`;
}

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
      await api(`/api/assets/${a.id}/comments`, { method: 'POST', json: { body, parentId: f.get('parentId') || undefined, timecode: f.get('at') && v ? Math.round(v.currentTime * 100) / 100 : undefined } });
      e.target.reset(); $('#replyTo').textContent = ''; a.comments = (a.comments || 0) + 1; loadComments();
    } catch (err) { alert(err.message); }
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
      ${c.timecode != null ? `<button class="tc n" data-seek="${c.timecode}">${clock(c.timecode)}</button>` : ''}<span class="dim n" style="font-size:12px">${when(c.createdAt)}</span>
      ${c.resolved ? '<span class="dim" style="font-size:12px">Resolved</span>' : ''}</header>
    <div class="body">${withMentions(c.body)}</div>
    <div class="tools">${c.parentId ? '' : `<button class="btn ghost" data-reply="${c.id}|${esc(c.author?.name || '')}">Reply</button>`}
      ${!c.parentId && edit ? `<button class="btn ghost" data-resolve="${c.id}|${!c.resolved}">${c.resolved ? 'Reopen' : 'Resolve'}</button>` : ''}
      ${c.author?.id === me.user.id || isAdmin() ? `<button class="btn ghost danger" data-delcomment="${c.id}">Delete</button>` : ''}</div></div>`;
  box.innerHTML = top.length ? top.map((c) => one(c) + current.comments.filter((r) => r.parentId === c.id).map(one).join('')).join('')
    : '<p class="dim" style="margin:0">No comments yet. Pause where something needs work and write it down.</p>';
  drawMarks();
}

async function patchClip(id, json) {
  try { const out = await api('/api/assets/' + id, { method: 'PATCH', json }); Object.assign(data.assets.find((x) => x.id === id) || {}, out); }
  catch (e) { alert(e.message); }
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
  if (d.resolve) { const [id, v] = d.resolve.split('|'); try { await api('/api/comments/' + id, { method: 'PATCH', json: { resolved: v === 'true' } }); loadComments(); } catch (err) { alert(err.message); } return; }
  if (d.delcomment) { if (!confirm('Delete this comment and its replies?')) return; try { await api('/api/comments/' + d.delcomment, { method: 'DELETE' }); loadComments(); } catch (err) { alert(err.message); } return; }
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
    } catch (err) { alert(err.message); }
  }
});
function mountClipControls(a) {
  const tags = $('#clipTags'); if (tags) tags.onchange = () => patchClip(a.id, { tags: tags.value.split(',').map((x) => x.trim()).filter(Boolean) });
  const rej = $('#clipReject'); if (rej) rej.onchange = () => patchClip(a.id, { rejected: rej.checked });
}

// Keyboard on the shoot page: Space play/pause, ← → one frame, 1–5 rate, C comment. Never while typing.
document.addEventListener('keydown', (e) => {
  if (!current || page !== 'shoots' || !sub || e.metaKey || e.ctrlKey || e.altKey || /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName)) return;
  const v = $('#v'), a = current.clip, step = 1 / (a.fps || 25);
  if (e.key === ' ' && v) { e.preventDefault(); v.paused ? v.play() : v.pause(); }
  else if (e.key === 'ArrowLeft' && v) { e.preventDefault(); v.pause(); v.currentTime = Math.max(0, v.currentTime - step); }
  else if (e.key === 'ArrowRight' && v) { e.preventDefault(); v.pause(); v.currentTime += step; }
  else if (/^[1-5]$/.test(e.key) && canEdit(current.shoot)) $(`[data-rate="${a.id}|${Number(e.key) === a.rating ? 0 : e.key}"]`)?.click();
  else if (e.key === '0' && canEdit(current.shoot)) { patchClip(a.id, { rating: 0 }).then(() => { $('#inspector').innerHTML = inspector(current.shoot, data.assets.find((x) => x.id === a.id)); mountClipControls(a); }); }
  else if (e.key === 'c') { e.preventDefault(); v?.pause(); $('#composeForm textarea')?.focus(); }
});

/* ---------- Search ---------- */
pages.search = async () => {
  const q = query.get('q') || '';
  if (!q.trim()) return '<h1>Search</h1><p class="dim">Search shoots and clips by name, place, camera, codec, tags, notes or comments.</p>';
  const r = await api('/api/search?q=' + encodeURIComponent(q));
  if (!r.shoots.length && !r.clips.length) return `<h1>Nothing found for “${esc(q)}”</h1><p class="dim">Try fewer or shorter words: “alst” finds Alster.</p>`;
  return `<div class="results"><h1>Results for “${esc(q)}”</h1>
    ${r.shoots.length ? `<h2>Shoots</h2><div class="cards">${r.shoots.map((s) => `<a class="card" href="#/shoots/${esc(s.id)}">${frame(poster(s.id))}<span><b>${esc(s.name)}</b><span class="sub n">${day(s.startAt)}, ${s.assetCount} clips</span></span></a>`).join('')}</div>` : ''}
    ${r.clips.length ? `<h2>Clips</h2><div class="strip">${r.clips.map((a) => `<a href="#/shoots/${esc(a.shootId)}?clip=${esc(a.id)}">${frame(a, `<span class="len n">${len(a.duration)}</span>`)}<span class="n">${esc(a.fileName)}</span><span class="dim">${esc(a.shootName)}, ${esc(camName(a))}</span></a>`).join('')}</div>` : ''}</div>`;
};
document.addEventListener('submit', (e) => {
  if (e.target.id !== 'findForm') return;
  e.preventDefault();
  const q = new FormData(e.target).get('q');
  go('search?q=' + encodeURIComponent(String(q || '')));
});

/* ---------- Activity ---------- */
pages.activity = async () => {
  const r = await api('/api/activity?limit=100');
  api('/api/activity/seen', { method: 'POST' }).then(() => { unread = 0; const b = $('nav .badge'); if (b) b.remove(); }).catch(() => {});
  if (!r.items.length) return '<h1>Activity</h1><p class="dim">Uploads, comments, shares and project changes from your teams show up here.</p>';
  const days = new Map();
  for (const i of r.items) { const k = day(i.createdAt); days.set(k, [...(days.get(k) || []), i]); }
  return `<h1>Activity</h1>${[...days].map(([d, list]) => `<h2 class="month">${esc(d)}</h2><div class="feed">${list.map((i) => `<a href="${esc(i.link)}"><time class="n">${new Date(i.createdAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</time><span>${esc(i.text)}</span></a>`).join('')}</div>`).join('')}`;
};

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
      else { const b = $('nav [data-page=activity]'); if (b) b.innerHTML = 'Activity' + (unread ? ` <span class="badge n">${unread}</span>` : ''); }
    }, 800);
  };
  source.onerror = () => { source.close(); source = null; setTimeout(listen, 5000); };
}
const baseRender = render;
render = async () => { await baseRender(); listen(); };

render();
