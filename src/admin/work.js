/* Hangar web app, part two: deliveries, board, schedule, account security, audit log, project and client pages.
 * Loaded after app.js and shares its globals. */
'use strict';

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
