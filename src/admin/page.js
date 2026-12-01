/* Hangar web app shell: helpers, routing, sign-in, setup wizard, settings and admin pages. Loaded first;
 * app.js, work.js and tool.js share its globals. */
const $ = (s, el = document) => el.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const bytes = (n) => { if (!n) return '0 B'; const u = ['B','KB','MB','GB','TB']; const i = Math.min(4, Math.floor(Math.log(n) / Math.log(1024))); return (n / 1024 ** i).toFixed(i > 1 ? 1 : 0) + ' ' + u[i]; };
const day = (v) => v ? new Date(v.length === 10 ? v + 'T12:00:00' : v).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
const when = (v) => v ? `${day(v)}, ${new Date(v).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}` : '';
const initials = (n) => esc(String(n || '?').split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase());
const cams = (s) => esc(s.cameras.map((c) => `${c.make} ${c.model}`.trim()).join(', '));
const cap = (v) => esc(String(v ?? '').charAt(0).toUpperCase() + String(v ?? '').slice(1));
const STATUSES = ['planning','shooting','editing','review','delivered','archived'];
const TEAM_ROLES = ['manager','editor','viewer'];
/** Routes: #/page, #/page/sub, plus ?query, e.g. #/shoots/<id>?clip=<assetId>&t=12.4 or #/settings/email. */
function parseHash() {
  const [path, q = ''] = location.hash.replace(/^#\/?/, '').split('?');
  const [p, s] = path.split('/');
  return { page: p || 'shoots', sub: s || '', query: new URLSearchParams(q) };
}
let token = localStorage.getItem('hangar.token'), me = null, { page, sub, query } = parseHash(), sgroup = page === 'settings' ? sub : '';
/** Navigate by changing the hash; the hashchange listener renders. */
function go(path) { const h = '#/' + path; if (location.hash === h) render(); else location.hash = h; }
addEventListener('hashchange', () => { ({ page, sub, query } = parseHash()); if (page === 'settings') sgroup = sub; render(); });
let health = {}, ws = {}, settingsData = null, setup = null, unread = 0, afterRender = null;
const data = { teams: [], projects: [], clients: [], shoots: [], assets: [], users: [] };

async function api(path, opts = {}) {
  const r = await fetch(path, { ...opts, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
    body: opts.json !== undefined ? JSON.stringify(opts.json) : undefined });
  if (r.status === 401 && path !== '/api/login' && !path.startsWith('/api/passkeys/')) { signOut(); throw new Error('Signed out'); }
  if (r.status === 204) return null;
  const out = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(out.error || 'Request failed (' + r.status + ')'), { errors: out.errors || {} });
  return out;
}
function signOut() { localStorage.removeItem('hangar.token'); token = null; me = null; render(); }

async function load() {
  const [m, sync, users] = await Promise.all([api('/api/me'), api('/api/sync?since=0'), api('/api/users')]);
  me = m; Object.assign(data, { teams: sync.teams, projects: sync.projects, clients: sync.clients, shoots: sync.shoots, assets: sync.assets, users });
  [health, ws] = await Promise.all([api('/api/health'), api('/api/workspace')]);
}
const isAdmin = () => me?.user.role === 'admin';
const myRole = (teamId) => me?.teams.find((t) => t.id === teamId)?.role;
/** Permission checks mirror the server: admins may do everything, others what their role in the team allows. */
const canIn = (teamId, perm) => isAdmin() || !!me?.teams.find((t) => t.id === teamId)?.perms?.includes(perm);
const canManage = (teamId) => canIn(teamId, 'members.manage');
const managedTeams = () => data.teams.filter((t) => canIn(t.id, 'projects.manage'));
let rolesData = null;
/** Role choices for a team member: built-in and custom roles; a custom role is sent as its id. */
const roleOptions = (sel) => (rolesData?.roles || TEAM_ROLES.map((id) => ({ id, name: cap(id) }))).map((r) => `<option value="${esc(r.id)}" ${r.id === sel ? 'selected' : ''}>${esc(r.name)}</option>`).join('');
const canDelete = (s) => isAdmin() || (!s.projectId ? s.createdBy === me.user.id : canManage(data.projects.find((p) => p.id === s.projectId)?.teamId));
const name = (list, id, empty = '') => esc(data[list].find((x) => x.id === id)?.name ?? empty);
const options = (list, sel, empty) => (empty !== undefined ? `<option value="">${esc(empty)}</option>` : '') + list.map((x) => `<option value="${esc(x.id)}" ${x.id === sel ? 'selected' : ''}>${esc(x.name)}</option>`).join('');

/** Small form dialog: fields = [{key,label,type,value,options,full}] → resolves to values or null. */
function form(title, fields, submit = 'Save') {
  const f = $('#dlgForm');
  f.innerHTML = `<h2>${esc(title)}</h2><div class="grid">${fields.map((x) => `<label class="${x.full ? 'full' : ''}">${esc(x.label)}${
    x.type === 'select' ? `<select name="${x.key}">${x.options}</select>`
    : x.type === 'textarea' ? `<textarea name="${x.key}">${esc(x.value)}</textarea>`
    : `<input name="${x.key}" type="${x.type || 'text'}" value="${esc(x.value)}" ${x.required ? 'required' : ''} ${x.type === 'password' ? 'autocomplete="new-password"' : ''}>`}</label>`).join('')}</div>
    <p class="err" id="dlgErr"></p><div class="actions"><button class="btn" value="cancel" formnovalidate>Cancel</button><button class="btn primary" value="ok">${esc(submit)}</button></div>`;
  const d = $('#dlg'); d.showModal();
  return new Promise((done) => { d.onclose = () => done(d.returnValue === 'ok' ? Object.fromEntries(new FormData(f)) : null); });
}
/* Modals instead of alert/confirm/prompt: one <dialog id="ask">, each call returns a promise.
   The action button comes first in the markup so Enter in the text field picks it; CSS shows it on the right. */
function modal({ title, text = '', ok = 'OK', cancel = 'Cancel', danger = false, input = null }) {
  const d = $('#ask');
  d.innerHTML = `<form method="dialog"><h2>${esc(title)}</h2>${text ? `<p class="dim">${esc(text)}</p>` : ''}${input !== null ? `<input name="v" value="${esc(input)}" required aria-label="${esc(title)}">` : ''}
    <div class="actions"><button class="btn ${danger ? 'destructive' : 'primary'}" value="ok">${esc(ok)}</button>${cancel ? `<button class="btn" value="" formnovalidate>${esc(cancel)}</button>` : ''}</div></form>`;
  return new Promise((done) => {
    d.onclose = () => { const yes = d.returnValue === 'ok'; done(input === null ? yes : yes ? d.querySelector('input').value.trim() || null : null); };
    d.returnValue = ''; d.showModal(); const f = d.querySelector(input !== null ? 'input' : '.actions .btn'); f.focus(); if (input !== null) f.select();
  });
}
const VERB = { Delete: 'Delete', Move: 'Move to Trash', Revoke: 'Revoke', Remove: 'Remove', Email: 'Send' };
/** A yes/no question. The first sentence is the title, the rest the explanation; the button names the action. */
function ask(msg, ok) {
  const i = msg.indexOf('?') + 1, verb = msg.split(' ')[0];
  return modal({ title: i ? msg.slice(0, i) : msg, text: i ? msg.slice(i).trim() : '', ok: ok || VERB[verb] || 'OK', danger: ['Delete', 'Move', 'Revoke', 'Remove'].includes(verb) });
}
/** Tells the person something went wrong (or what happened). Nothing when the session ended: the sign-in page says enough. */
const notice = (msg, title = 'That didn\u2019t work') => !token || msg === 'Signed out' ? Promise.resolve() : modal({ title, text: msg, cancel: '' });
const askText = (title, value = '') => modal({ title, input: value, ok: 'Save' });
async function act(fn) { try { await fn(); await load(); render(); } catch (e) { notice(e.message); } }
const confirmDel = (what) => ask(`Delete ${what}? This cannot be undone.`);

/* Settings: one field per registry entry (GET /api/admin/settings); env-locked ones are read-only. */
const allSettings = () => settingsData.groups.flatMap((g) => g.settings);
function field(s) {
  const n = `name="${esc(s.key)}" ${s.locked ? 'disabled' : ''}`, v = s.value;
  const input = s.type === 'boolean' ? `<select ${n}><option value="true" ${v ? 'selected' : ''}>On</option><option value="false" ${v ? '' : 'selected'}>Off</option></select>`
    : s.type === 'enum' ? `<select ${n}>${s.options.map((o) => `<option value="${esc(o)}" ${o === v ? 'selected' : ''}>${esc(s.labels?.[o] ?? o)}</option>`).join('')}</select>`
    : s.type === 'list' ? s.options.map((o) => `<label class="check"><input type="checkbox" ${n} value="${esc(o)}" ${v.includes(o) ? 'checked' : ''}>${esc(s.labels?.[o] ?? o)}</label>`).join('')
    : s.secret ? `<input type="password" ${n} autocomplete="new-password" placeholder="${v.set ? 'Saved. Leave empty to keep it' : 'Not set'}">${v.set && !s.locked ? `<label class="check"><input type="checkbox" data-clear="${esc(s.key)}">Remove the saved value</label>` : ''}`
    : s.multiline ? `<textarea ${n}>${esc(v)}</textarea>`
    : s.key === 'workspace.accentColor' ? `<input type="color" ${n} value="${esc(v)}">`
    : `<input type="${s.type === 'number' ? 'number' : 'text'}" step="any" ${n} value="${esc(v)}">${s.key === 'workspace.logo' && !s.locked ? '<input type="file" accept="image/png,image/jpeg,image/svg+xml,image/webp" data-logo>' : ''}`;
  return `<label class="${s.multiline || s.type === 'list' || s.key === 'workspace.logo' ? 'full' : ''}">${esc(s.label)}${input}<span class="dim">${esc(s.description)}</span>
    ${s.locked ? `<span class="lock">Set by the environment variable ${esc(s.env)}. Change it there.</span>` : ''}<span class="err" data-err="${esc(s.key)}"></span></label>`;
}
/** Changed values of a settings form, ready for PATCH. */
function collect(form) {
  const out = {};
  for (const s of allSettings().filter((x) => !x.locked && form.querySelector(`[name="${x.key}"]`))) {
    const els = [...form.querySelectorAll(`[name="${s.key}"]`)], raw = els[0].value;
    let v;
    if (s.type === 'list') v = els.filter((e) => e.checked).map((e) => e.value);
    else if (s.secret) { if (form.querySelector(`[data-clear="${s.key}"]`)?.checked) { out[s.key] = null; continue; } if (!raw) continue; v = raw; }
    else v = s.type === 'boolean' ? raw === 'true' : s.type === 'number' ? (raw === '' ? null : Number(raw)) : raw;
    if (JSON.stringify(v) !== JSON.stringify(s.value)) out[s.key] = v;
  }
  return out;
}
/** PATCH the changed values; shows per-field errors. Resolves true when saved (or nothing changed). */
async function saveSettings(form, msg) {
  form.querySelectorAll('[data-err]').forEach((e) => { e.textContent = ''; });
  const patch = collect(form);
  if (!Object.keys(patch).length) { if (msg) msg.textContent = 'No changes.'; return true; }
  try { settingsData = await api('/api/admin/settings', { method: 'PATCH', json: patch }); ws = await api('/api/workspace');
    if (msg) msg.textContent = 'Saved.'; return true; }
  catch (e) { for (const [k, m] of Object.entries(e.errors)) { const el = form.querySelector(`[data-err="${k}"]`); if (el) el.textContent = m; }
    if (msg) msg.textContent = e.message; return false; }
}
const checksHtml = (c) => `<h3>Storage checks</h3><div class="rows">${[['Library', c.library, 'Originals'], ['Cache', c.cache, 'Proxies and posters'], ['Ingest', c.ingest, 'Watch folder for new footage']].map(([n, x, what]) =>
  `<div><span class="grow"><span style="font-weight:500">${n}</span><span class="path" style="font-size:13px;color:var(--body)">${esc(x.path)}</span><span class="sub">${what}</span></span>
    <span class="${x.ok ? 'ok n' : 'bad'}" style="font-size:13px;font-weight:500">${x.ok ? bytes(x.free) + ' free' : esc(x.error)}</span></div>`).join('')}
  <div><span class="grow"><span style="font-weight:500">Database</span></span><span class="${c.database.ok ? 'ok' : 'bad'}" style="font-size:13px;font-weight:500">${esc(c.database.ok ? c.database.version : c.database.error)}</span></div></div>`;
const testMail = '<p style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin:0 0 24px"><button class="btn" type="button" id="testMail">Send test email</button> <span class="dim" id="testMsg" style="font-size:13px">Save first, then send yourself a test.</span></p>';

const WIZARD = [
  { id: 'workspace', title: 'Name your workspace', intro: 'Clients see this name and logo on share pages and in every email Hangar sends for you.', keys: (s) => s.group === 'workspace' },
  { id: 'storage', title: 'Connect storage', intro: 'Hangar checked the folders it was started with. Originals stay where you put them, proxies and posters live on the cache disk.', keys: (s) => ['storage', 'import'].includes(s.group), checks: true },
  { id: 'email', title: 'Set up email', intro: 'Hangar sends invitations, share links and import alerts by email. Save your provider, then send yourself a test.', keys: (s) => s.group === 'email', test: true },
  { id: 'team', title: 'Invite your team', intro: 'Create the first team and, if you like, its first project.', keys: (s) => s.group === 'team', team: true },
  { id: 'done', title: 'Ready to go', intro: 'Hangar is set up. You can change all of this later under Settings.', keys: () => false },
];
async function wizard() {
  settingsData ??= await api('/api/admin/settings'); setup = await api('/api/setup');
  const i = Math.max(0, WIZARD.findIndex((w) => w.id === setup.step)), w = WIZARD[i];
  const teamPart = w.team ? `<label>Team name<input name="_team" placeholder="${data.teams.length ? 'Already have: ' + esc(data.teams.map((t) => t.name).join(', ')) : 'Production'}"></label>
    <label>First project<input name="_project" placeholder="Harbour image film"><span class="dim">Optional</span></label>
    <p class="full dim" style="margin:0;font-size:13px">Add people under People afterwards. With invitation emails on, they get a sign-in link.</p>` : '';
  const body = w.id === 'done' ? `<div class="actions" style="justify-content:flex-start"><button class="btn primary" type="button" id="wizFinish" style="height:40px;padding:0 20px">Open Hangar</button></div>`
    : `${w.checks ? checksHtml(setup.checks) + '<p style="margin:-8px 0 28px"><button class="btn" type="button" id="wizRecheck">Check again</button></p>' : ''}${w.test ? testMail : ''}
      <form id="wizForm" class="grid">${allSettings().filter(w.keys).map(field).join('')}${teamPart}
      <div class="full actions" style="justify-content:flex-start;margin-top:8px">${i ? '<button class="btn" type="button" id="wizBack" style="height:40px">Back</button>' : ''}
      <button class="btn primary" style="height:40px;padding:0 20px">Continue</button><button class="btn ghost" type="button" id="wizLater" style="height:40px">Finish later</button>
      <span class="dim" id="wizMsg" style="align-self:center;font-size:13px"></span></div></form>`;
  return `<div class="setup"><aside aria-label="Setup steps"><ol class="steps">${WIZARD.map((x, j) => `<li class="${j === i ? 'on' : j < i ? 'done' : ''}" ${j === i ? 'aria-current="step"' : ''}><b>${j < i ? '✓' : j + 1}</b>${esc(x.title)}</li>`).join('')}</ol>
    <p>You can change every setting later under Settings and skip the optional steps.</p></aside>
    <section><h1>${esc(w.title)}</h1><p class="dim">${esc(w.intro)}</p>${body}</section></div>`;
}
const wizardActive = () => isAdmin() && health.needsSetup && !me.user.mustChangePassword && !sessionStorage.getItem('hangar.setupLater');
async function wizardStep(step, body = {}) { setup = await api('/api/setup', { method: 'POST', json: { step, ...body } }); health.needsSetup = setup.needsSetup; render(); }

const pages = {
  shoots() {
    const rows = [...data.shoots].sort((a, b) => b.startAt.localeCompare(a.startAt));
    const inbox = rows.filter((s) => !s.projectId).length;
    return `<div class="bar"><h1>Shoots</h1><span class="dim n" style="font-size:13px">${rows.length} ${rows.length === 1 ? 'shoot' : 'shoots'}, ${inbox} in the Inbox</span></div><div class="wrap"><table>
      <tr><th>Date</th><th>Shoot</th><th>Cameras</th><th class="r">Clips</th><th class="r">Size</th><th>Project</th><th></th></tr>
      ${rows.map((s) => `<tr><td class="n" style="white-space:nowrap;color:var(--body)">${day(s.startAt)}</td><td><span style="font-weight:600">${esc(s.name)}</span>${s.place ? `<div class="sub">${esc(s.place)}</div>` : ''}</td>
        <td style="font-size:13px;color:var(--body)">${cams(s)}</td>
        <td class="n r">${s.assetCount}</td><td class="n r" style="white-space:nowrap">${bytes(s.size)}</td>
        <td><select data-shoot="${esc(s.id)}" aria-label="Project for ${esc(s.name)}">${options(data.projects, s.projectId, 'Inbox')}</select></td>
        <td class="act"><button class="btn" data-rename="${esc(s.id)}">Edit</button>${canDelete(s) ? ` <button class="btn danger" data-delshoot="${esc(s.id)}">Move to Trash</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="7" class="dim">No footage yet. Copy files into the ingest folder or upload from the Mac or iPhone app.</td></tr>'}
    </table></div>`;
  },
  projects() {
    return `<div class="bar"><h1>Projects</h1>${managedTeams().length ? '<button class="btn primary" id="newProject">New project</button>' : ''}</div><div class="wrap"><table>
      <tr><th>Project</th><th>Client</th><th>Team</th><th>Status</th><th>Due</th><th class="r">Shoots</th><th class="r">Size</th><th></th></tr>
      ${data.projects.map((p) => `<tr><td style="font-weight:600"><span class="dot" style="background:${esc(p.color || '#D6D6D3')}"></span><a href="#/projects/${esc(p.id)}" style="text-decoration:none">${esc(p.name)}</a></td>
        <td>${name('clients', p.clientId)}</td><td>${name('teams', p.teamId)}</td><td style="color:var(--body)">${cap(p.status)}</td>
        <td class="n" style="white-space:nowrap">${day(p.dueOn)}</td><td class="n r">${p.shootCount}</td><td class="n r" style="white-space:nowrap">${bytes(p.size)}</td>
        <td class="act">${canManage(p.teamId) ? `<button class="btn" data-project="${esc(p.id)}">Edit</button> <button class="btn danger" data-delproject="${esc(p.id)}">Delete</button>` : ''}</td></tr>`).join('')
        || `<tr><td colspan="8" class="dim">${data.teams.length ? 'No projects yet.' : 'Create a team first, then projects for it.'}</td></tr>`}
    </table></div>`;
  },
  clients() {
    const canCreate = isAdmin() || managedTeams().length;
    return `<div class="bar"><h1>Clients</h1>${canCreate ? '<button class="btn primary" id="newClient">New client</button>' : ''}</div><div class="wrap"><table>
      <tr><th>Client</th><th>Contact</th><th>Email</th><th>Phone</th><th>Team</th><th class="r">Projects</th><th></th></tr>
      ${data.clients.map((c) => `<tr><td style="font-weight:600"><a href="#/clients/${esc(c.id)}" style="text-decoration:none">${esc(c.name)}</a></td><td>${esc(c.contact)}</td><td>${c.email ? `<a href="mailto:${esc(c.email)}">${esc(c.email)}</a>` : ''}</td>
        <td class="n" style="white-space:nowrap">${esc(c.phone)}</td><td>${c.teamId ? name('teams', c.teamId) : '<span class="dim">All teams</span>'}</td>
        <td class="n r">${data.projects.filter((p) => p.clientId === c.id).length}</td>
        <td class="act">${(c.teamId ? canIn(c.teamId, 'clients.manage') : isAdmin()) ? `<button class="btn" data-client="${esc(c.id)}">Edit</button> <button class="btn danger" data-delclient="${esc(c.id)}">Delete</button>` : ''}</td></tr>`).join('')
        || '<tr><td colspan="7" class="dim">No clients yet.</td></tr>'}
    </table></div>`;
  },
  async teams() {
    rolesData = await api('/api/roles').catch(() => null);
    return `<div class="bar"><h1>Teams</h1>${isAdmin() ? '<button class="btn primary" id="newTeam">New team</button>' : ''}</div>
      ${data.teams.map((t) => `<section style="margin-bottom:40px"><div class="bar" style="margin-bottom:8px"><h2 style="font-size:22px"><span class="dot" style="background:${esc(t.color || '#D6D6D3')}"></span>${esc(t.name)}
        <span class="dim n" style="font-size:13px;font-weight:400;margin-left:6px">${t.members.length} ${t.members.length === 1 ? 'person' : 'people'}</span></h2>
        ${canManage(t.id) ? `<button class="btn" data-addmember="${esc(t.id)}">Add person</button> <button class="btn" data-team="${esc(t.id)}">Rename</button>` : ''}
        ${isAdmin() ? `<button class="btn danger" data-delteam="${esc(t.id)}">Delete</button>` : ''}</div>
        <div class="wrap"><table style="min-width:560px"><tr><th>Person</th><th>Email</th><th>Role in team</th><th></th></tr>${t.members.map((m) => `<tr><td><span style="display:flex;align-items:center;gap:10px"><span class="ini" style="width:28px;height:28px;font-size:11px">${initials(m.name)}</span>${esc(m.name)}</span></td><td style="color:var(--body)">${esc(m.email)}</td>
          <td>${canManage(t.id) ? `<select data-memberrole="${esc(t.id)}|${esc(m.userId)}" aria-label="Role of ${esc(m.name)}">${roleOptions(m.roleId || m.role)}</select>` : esc(m.roleName || cap(m.role))}</td>
          <td class="act">${canManage(t.id) ? `<button class="btn danger" data-removemember="${esc(t.id)}|${esc(m.userId)}">Remove</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="4" class="dim">Nobody in this team yet.</td></tr>'}</table></div></section>`).join('')
      || '<p class="dim">No teams yet.</p>'}`;
  },
  users() {
    return `<div class="bar"><h1>People</h1><button class="btn primary" id="newUser">New person</button></div><div class="wrap"><table>
      <tr><th>Name</th><th>Email</th><th>Role</th><th>Teams</th><th>Status</th><th>Sign-in</th><th>Last seen</th><th></th></tr>
      ${data.users.map((u) => `<tr><td><span style="display:flex;align-items:center;gap:10px;font-weight:600"><span class="ini" style="width:28px;height:28px;font-size:11px;font-weight:600">${initials(u.name || u.email)}</span>${esc(u.name)}</span></td><td style="color:var(--body)">${esc(u.email)}</td><td>${cap(u.role)}</td>
        <td style="font-size:13px;color:var(--body)">${(u.teams || []).map((t) => `${esc(t.name)} (${cap(t.role).toLowerCase()})`).join(', ')}</td>
        <td style="font-size:13px">${!u.active ? '<span class="dim">Deactivated</span>' : u.accessUntil && u.accessUntil < new Date().toISOString().slice(0, 10) ? '<span class="bad">Access ended</span>' : u.mustChangePassword ? '<span class="dim">Must change password</span>' : 'Active'}${u.accessUntil ? `<div class="sub n">Until ${day(u.accessUntil)}</div>` : ''}</td>
        <td style="font-size:13px;color:var(--body)">${u.security ? [u.security.passkeys ? (u.security.passkeys === 1 ? 'Passkey' : u.security.passkeys + ' passkeys') : '', u.security.twoFactor ? 'Two-factor' : ''].filter(Boolean).join(', ') || 'Password only' : ''}</td>
        <td class="n" style="font-size:13px;color:var(--body);white-space:nowrap">${u.lastSeen ? when(u.lastSeen) : '<span class="dim">Never</span>'}</td>
        <td class="act"><button class="btn" data-user="${esc(u.id)}">Edit</button> ${u.id !== me.user.id ? `<button class="btn danger" data-deluser="${esc(u.id)}">Delete</button>` : ''}</td></tr>`).join('')}
    </table></div>`;
  },
  async account() {
    const [np, tf, pk] = me.user.mustChangePassword ? [null, null, null] : await Promise.all([api('/api/me/notifications').catch(() => null), api('/api/me/2fa').catch(() => null), api('/api/me/passkeys').catch(() => null)]);
    return `<div class="bar"><h1>Your account</h1></div>${me.user.mustChangePassword ? '<p class="note">You signed in with a generated password. Set your own email and password to continue.</p>' : ''}
      <form id="accountForm" class="grid" style="max-width:640px" autocomplete="off">
        <label>Name<input name="name" value="${esc(me.user.name)}"></label><label>Email<input name="email" type="email" value="${esc(me.user.email)}"></label>
        <label>New password<input name="password" type="password" autocomplete="new-password"><span class="dim">At least 10 characters</span></label>
        <label>Current password<input name="currentPassword" type="password" autocomplete="current-password"><span class="dim">Needed to change your email or password</span></label>
        <div class="full" style="display:flex;align-items:center;gap:12px"><button class="btn primary" style="height:40px;padding:0 20px">Save</button> <span id="accountMsg" class="dim" style="font-size:13px"></span></div></form>
      <h2 style="margin:40px 0 4px">Signed-in devices</h2><div class="rows" style="max-width:640px">
      ${me.devices.map((d) => `<div><span class="grow"><span style="font-weight:500">${esc(d.name)}</span><span class="sub">${d.current ? 'This browser' : 'Last seen ' + when(d.lastSeen)}</span></span>
        ${d.current ? '' : `<button class="btn" data-device="${esc(d.id)}">Sign out</button>`}</div>`).join('')}</div>
      ${tf ? `<h2 style="margin:40px 0 4px">Two-factor sign-in</h2><div id="tfBox" style="max-width:640px">${tf.enabled
        ? `<p class="lede" style="margin:4px 0 12px">On. Signing in asks for a code from your authenticator app. ${tf.backupCodesLeft} backup ${tf.backupCodesLeft === 1 ? 'code' : 'codes'} left.</p><form id="tfOff" style="display:flex;gap:8px;align-items:flex-end;flex-wrap:wrap"><label style="flex:1;min-width:220px">Current password to turn it off<input type="password" name="currentPassword" autocomplete="current-password" required></label><button class="btn danger">Turn off</button></form>`
        : '<p class="lede" style="margin:4px 0 12px">Off. With it on, signing in also needs a code from an authenticator app such as 1Password, Google Authenticator or the iPhone Passwords app.</p><button class="btn" id="tfSetup">Set up two-factor sign-in</button>'}<p class="err" id="tfErr"></p></div>` : ''}
      ${pk && window.PublicKeyCredential?.parseCreationOptionsFromJSON ? `<h2 style="margin:40px 0 4px">Passkeys</h2><p class="lede" style="margin:4px 0 12px">Sign in with Touch ID, Face ID or a security key instead of typing your password.</p>
        <div class="rows" style="max-width:640px;margin-bottom:12px">${pk.map((k) => `<div><span class="grow"><span style="font-weight:500">${esc(k.name)}</span><span class="sub">Added ${day(k.createdAt)}${k.lastUsedAt ? ', last used ' + when(k.lastUsedAt) : ''}</span></span><button class="btn" data-delpasskey="${esc(k.id)}">Remove</button></div>`).join('')}</div>
        <button class="btn" id="addPasskey">Add a passkey</button><p class="err" id="pkErr"></p>` : ''}
      ${np ? `<h2 style="margin:40px 0 4px">Notifications</h2><p class="lede" style="margin:4px 0 16px">Choose what reaches you by email. Quiet hours hold emails back; the daily digest sums up what happened.</p>
      <form id="notifyForm" style="max-width:640px;display:flex;flex-direction:column;gap:20px"><div class="rows" style="margin:0">
        ${np.kinds.map((k) => `<div><span class="grow"><span>${esc(k.label)}</span>${k.allowed ? '' : '<span class="sub">Off for everyone in Settings &gt; Email</span>'}</span>
          <label class="check"><input type="checkbox" name="email" value="${esc(k.id)}" ${np.email.includes(k.id) ? 'checked' : ''} ${k.allowed ? '' : 'disabled'}> Email</label></div>`).join('')}</div>
        <div><h3 style="margin:0 0 8px">Daily digest</h3><div style="display:flex;flex-wrap:wrap;gap:8px 20px">${np.groups.map((g) => `<label class="check"><input type="checkbox" name="digest" value="${esc(g.id)}" ${np.digest.includes(g.id) ? 'checked' : ''}> ${esc(g.label)}</label>`).join('')}</div></div>
        <div class="grid" style="grid-template-columns:repeat(3,minmax(0,1fr))"><label>Digest at<input type="time" name="digestAt" value="${esc(np.digestAt)}"></label>
          <label>Quiet from<input type="time" name="quietFrom" value="${esc(np.quietFrom || '')}"></label><label>Until<input type="time" name="quietTo" value="${esc(np.quietTo || '')}"></label></div>
        <div style="display:flex;align-items:center;gap:12px"><button class="btn primary">Save notifications</button><span id="notifyMsg" class="dim" style="font-size:13px"></span></div></form>` : ''}`;
  },
  async roles() {
    rolesData = await api('/api/roles');
    const { roles, perms } = rolesData, groups = [...new Set(perms.map((p) => p.group))];
    return `<div class="bar"><h1>Roles and permissions</h1><button class="btn primary" id="newRole">New role</button></div>
      <p class="lede" style="max-width:720px">A role is a set of permissions inside a team. Built-in roles are fixed; copy one into a custom role and change it. Admins can do everything in every team. Every change is in the audit log.</p>
      <div class="wrap"><table class="matrix"><tr><th>Permission</th>${roles.map((r) => `<th class="c"><span style="display:block;font-weight:600;color:var(--ink)">${esc(r.name)}</span>
        <span class="sub">${r.builtIn ? 'Built-in' : 'Custom, like ' + cap(r.base)}, ${r.people} ${r.people === 1 ? 'person' : 'people'}</span>
        ${r.builtIn ? '' : `<span style="display:flex;gap:4px;justify-content:center;margin-top:6px"><button class="btn small" data-editrole="${esc(r.id)}">Edit</button><button class="btn small danger" data-delrole="${esc(r.id)}" aria-label="Delete ${esc(r.name)}">Delete</button></span>`}</th>`).join('')}</tr>
      ${groups.map((g) => `<tr><th colspan="${roles.length + 1}" style="padding-top:20px;font-size:13px;color:var(--ink)">${esc(g)}</th></tr>${perms.filter((p) => p.group === g).map((p) => `<tr><td>${esc(p.label)}${p.hint ? `<div class="sub">${esc(p.hint)}</div>` : ''}</td>
        ${roles.map((r) => { const on = r.perms.includes(p.id), label = `${p.label} for ${r.name}`;
          return `<td class="c">${r.builtIn ? (on ? `<span aria-label="${esc(label)}: allowed">✓</span>` : `<span class="dim" aria-label="${esc(label)}: not allowed">–</span>`)
            : `<input type="checkbox" data-roleperm="${esc(r.id)}|${esc(p.id)}" aria-label="${esc(label)}" ${on ? 'checked' : ''}>`}</td>`; }).join('')}</tr>`).join('')}`).join('')}
      </table></div><p class="dim" style="font-size:13px;margin-top:12px">The Mac and iPhone apps show a custom role as its base role. Deleting a custom role moves its people to that base role.</p>`;
  },
  async trash() {
    const items = await api('/api/trash');
    return `<div class="bar"><h1>Trash</h1><span class="dim n" style="font-size:13px">${items.length} ${items.length === 1 ? 'item' : 'items'}, ${bytes(items.reduce((n, t) => n + (t.size || 0), 0))}</span></div>
      <p class="lede">Deleted footage disappears from every app and stays here until the date shown. Then it is removed for good.</p><div class="wrap"><table>
      <tr><th>Item</th><th>Shoot</th><th class="r">Clips</th><th class="r">Size</th><th>Deleted</th><th>Removed for good</th><th></th></tr>
      ${items.map((t) => `<tr><td><span style="font-weight:600">${esc(t.label)}</span><div class="sub">${cap(t.kind)}</div></td>
        <td style="color:var(--body)">${esc(t.shootName)}</td><td class="n r">${t.clipCount}</td><td class="n r" style="white-space:nowrap">${bytes(t.size)}</td>
        <td class="n" style="font-size:13px;color:var(--body);white-space:nowrap">${when(t.deletedAt)}</td><td class="n" style="white-space:nowrap">${day(t.purgeAt)}</td>
        <td class="act"><button class="btn primary" data-restore="${esc(t.id)}">Restore</button>${isAdmin() ? ` <button class="btn danger" data-purge="${esc(t.id)}">Delete now</button>` : ''}</td></tr>`).join('')
        || '<tr><td colspan="7" class="dim">The Trash is empty.</td></tr>'}</table></div>`;
  },
  async settings() {
    settingsData = await api('/api/admin/settings');
    const g = settingsData.groups.find((x) => x.id === sgroup) || settingsData.groups[0]; sgroup = g.id;
    const log = g.id === 'email' ? await api('/api/admin/email-log').catch(() => null) : null;
    const extra = g.id === 'email' ? testMail : g.id === 'storage' ? checksHtml((await api('/api/setup')).checks) : '';
    return `<div class="split">
      <aside><h1 style="margin-bottom:16px">Settings</h1><div class="side" role="list">${settingsData.groups.map((x) => `<button data-sgroup="${x.id}" ${x.id === g.id ? 'aria-current="page"' : ''}>${esc(x.label)}</button>`).join('')}</div>
      ${health.needsSetup ? '<button class="btn" id="wizResume" style="margin-top:16px">Continue setup</button>' : ''}</aside>
      <section style="padding-top:4px"><h2 style="font-size:22px;margin-bottom:24px">${esc(g.label)}</h2>${extra}<form id="settingsForm" class="grid">${g.settings.map(field).join('')}
      <div class="full" style="display:flex;align-items:center;gap:12px;padding-top:4px"><button class="btn primary" style="height:40px;padding:0 20px">Save</button> <span class="dim" id="settingsMsg" style="font-size:13px"></span></div></form>${log ? emailLog(log) : ''}</section></div>`;
  },
  async server() {
    const [s, m, tk] = await Promise.all([api('/api/status'), api('/api/mcp').catch(() => null), api('/api/me/tokens').catch(() => [])]);
    const busy = s.queue.waiting + s.queue.running;
    clearTimeout(serverPoll); if (busy) serverPoll = setTimeout(() => { if (page === 'server') render(); }, 4000);
    const STATE = { waiting: 'Waiting', running: 'Importing', done: 'Done', failed: 'Failed' };
    return `<div class="bar"><h1>Server</h1></div><div class="stat">
      <div><b>${busy}</b><span>Importing</span></div><div><b>${s.queue.done}</b><span>Imported</span></div>
      <div><b class="${s.queue.failed ? 'bad' : ''}">${s.queue.failed}</b><span>Failed</span></div><div><b>${bytes(s.storage.library)}</b><span>Library</span></div>
      <div><b>${bytes(s.storage.cache)}</b><span>Proxies</span></div><div><b>${bytes(s.storage.free)}</b><span>Free</span></div></div>
      <div class="bar" style="margin:0 0 4px"><h2 style="margin:0">Import queue</h2>${busy ? '<span class="dim" style="font-size:13px">Updates by itself while files import</span>' : ''}<span style="flex:1"></span>
        ${isAdmin() && s.queue.failed ? '<button class="btn" id="retryAll">Retry failed</button>' : ''}${isAdmin() && (s.queue.done || s.queue.failed) ? ' <button class="btn" id="clearJobs">Clear finished</button>' : ''}</div>
      <div class="wrap"><table style="min-width:620px"><tr><th class="r">Job</th><th>File</th><th>Status</th><th>Updated</th><th></th></tr>${s.recent.map((j) => `<tr><td class="n r dim">${j.id}</td>
        <td style="font-weight:500">${esc(j.path.split('/').pop())}</td><td><span class="${j.status === 'failed' ? 'bad' : j.status === 'done' ? 'ok' : 'dim'}">${STATE[j.status] || cap(j.status)}</span>${j.error ? `<div class="sub">${esc(j.error)}</div>` : ''}</td>
        <td class="n" style="font-size:13px;color:var(--body);white-space:nowrap">${when(j.updated)}</td><td class="act">${isAdmin() && j.status === 'failed' ? `<button class="btn" data-retryjob="${j.id}">Retry</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="5" class="dim">Nothing imported yet.</td></tr>'}</table></div>
      ${m ? mcpSection(m, tk) : ''}`;
  },
};

const MAIL = { test: 'Test email', invite: 'Invitation', share: 'Share link', deleted: 'Footage deleted', failed: 'Import failed', mention: 'Mention', delivery: 'Delivery ready', decision: 'Approval or changes', task: 'Task assigned', callsheet: 'Call sheet', reminder: 'Delivery reminder', code: 'Sign-in code', digest: 'Daily digest' };
const emailLog = (log) => `<h2 style="margin:40px 0 4px">Recently sent</h2><p class="lede" style="margin:4px 0 12px">The last ${log.length} emails. Kept for 90 days.</p><div class="wrap"><table style="min-width:620px"><tr><th>Sent</th><th>To</th><th>Message</th><th>Status</th></tr>
  ${log.map((l) => `<tr><td class="n" style="font-size:13px;white-space:nowrap;color:var(--body)">${when(l.at)}</td><td>${esc(l.to)}</td><td>${esc(l.subject)}<div class="sub">${esc(MAIL[l.template] || l.template)}</div></td>
    <td>${l.status === 'sent' ? '<span class="ok">Sent</span>' : `<span class="bad">Failed</span><div class="sub">${esc(l.error || '')}</div>`}</td></tr>`).join('') || '<tr><td colspan="4" class="dim">Nothing sent yet.</td></tr>'}</table></div>`;
let serverPoll;
/** AI assistants: the address to paste into an MCP client, the tools, and the person's own tokens. */
function mcpSection(m, tk) {
  return `<h2 style="margin:40px 0 4px">AI assistants (MCP)</h2><p class="lede" style="margin:4px 0 16px;max-width:680px">Connect Claude or another MCP client to Hangar. Assistants act with the rights of the person whose token they use, and every call is in the audit log.</p>
    ${m.enabled ? '' : `<p class="note">MCP is off. ${isAdmin() ? 'Turn it on under Settings, Integrations.' : 'Ask an admin to turn it on.'}</p>`}
    ${m.url ? `<div style="display:flex;gap:8px;align-items:center;max-width:680px;margin-bottom:20px"><input readonly value="${esc(m.url)}" aria-label="Server address for MCP clients" style="flex:1" id="mcpUrl"><button class="btn" data-copy="#mcpUrl">Copy</button></div>` : ''}
    <h3 style="margin:0 0 8px">Your tokens</h3><div class="rows" style="max-width:680px;margin-bottom:12px">${tk.map((t) => `<div><span class="grow"><span style="font-weight:500">${esc(t.name)}</span><span class="sub">Created ${day(t.createdAt)}, ${t.lastUsedAt ? 'last used ' + when(t.lastUsedAt) : 'not used yet'}</span></span><button class="btn danger" data-revoke="${esc(t.id)}">Revoke</button></div>`).join('') || '<div class="dim">No tokens yet.</div>'}</div>
    <button class="btn" id="newToken">New token</button>
    <details style="margin-top:24px;max-width:680px"><summary style="cursor:pointer;font-weight:600">${m.tools.length} tools assistants may use</summary><div class="rows">${m.tools.map((t) => `<div><span class="grow"><code>${esc(t.name)}</code><span class="sub">${esc(t.description)}</span></span></div>`).join('')}</div></details>`;
}

async function render() {
  const app = $('#app');
  if (!token) {
    if (!health.name) health = await api('/api/health').catch(() => ({}));
    app.innerHTML = `<main class="login-page"><section class="slate" aria-hidden="true"><div class="row"><span>${esc(health.name || 'Hangar')}</span><span class="rec">Online</span></div>
      <div class="clock" id="tc">00:00:00<b>:00</b></div><div class="row"><span>${esc(location.host)}</span><span>25 fps</span></div></section><form class="login" id="login"><div class="head"><span class="brand" style="padding:0 0 12px"><span class="mark" aria-hidden="true">${esc((health.name || 'H')[0])}</span></span><h1>Sign in to ${esc(health.name || 'Hangar')}</h1><p>${esc(location.host)}</p></div>
      <label>Email<input name="email" type="email" required autocomplete="username"></label>
      <label>Password<input name="password" type="password" required autocomplete="current-password"></label><p class="err" id="loginErr" role="alert"></p><button class="btn primary">Sign in</button>${window.PublicKeyCredential?.parseRequestOptionsFromJSON ? '<button class="btn" type="button" id="passkeyLogin">Sign in with a passkey</button>' : ''}
      <p class="foot">Got an invitation email? Open its link to set your password. Clients open shares from their link and don't need an account.</p></form></main>`;
    const tc = () => { const el = document.getElementById('tc'); if (!el) return clearInterval(window.tcTimer); const d = new Date(), p = (n) => String(n).padStart(2, '0');
      el.innerHTML = `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}<b>:${p(Math.floor(d.getMilliseconds() / 40))}</b>`; };
    clearInterval(window.tcTimer); tc(); window.tcTimer = matchMedia('(prefers-reduced-motion:reduce)').matches ? 0 : setInterval(tc, 40);
    $('#login').onsubmit = async (e) => {
      e.preventDefault();
      try { const r = await api('/api/login', { method: 'POST', json: { ...Object.fromEntries(new FormData(e.target)), device: 'Web admin' } });
        token = r.token; localStorage.setItem('hangar.token', token); await load(); if (me.user.mustChangePassword) page = 'account'; render(); }
      catch (err) {
        if (err.errors?.code && !$('#login [name=code]')) {
          $('#loginErr').insertAdjacentHTML('beforebegin', '<label>Code from your authenticator app<input name="code" inputmode="numeric" autocomplete="one-time-code" required><span class="dim">Or one of your backup codes</span></label>');
          $('#login [name=code]').focus(); $('#loginErr').textContent = '';
        } else $('#loginErr').textContent = err.message;
      }
    };
    return;
  }
  if (!me) { try { await load(); } catch { return; } }
  if (me.user.mustChangePassword) page = 'account';
  const tabs = ['shoots', 'projects', 'board', 'schedule', 'deliveries', 'clients', 'teams', 'activity', ...(isAdmin() ? ['users', 'roles'] : []), 'trash', 'account', 'server', ...(isAdmin() ? ['settings', 'audit'] : [])];
  if (page === 'people') page = 'users';
  if (!tabs.includes(page) && page !== 'search') page = 'shoots';
  const LABELS = { shoots: 'Library', users: 'People', roles: 'Roles', audit: 'Audit log', activity: 'Activity' };
  const ICONS = { shoots: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7 5v14M17 5v14M3 9h4M3 15h4M17 9h4M17 15h4"/>', projects: '<path d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2z"/>',
    clients: '<path d="M4 20V8l8-4 8 4v12"/><path d="M9 20v-6h6v6"/>', board: '<rect x="3" y="4" width="5" height="16" rx="1"/><rect x="10" y="4" width="5" height="10" rx="1"/><rect x="17" y="4" width="4" height="13" rx="1"/>',
    schedule: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>', deliveries: '<path d="M4 12l16-8-6 16-2-7z"/>',
    teams: '<circle cx="9" cy="8" r="3"/><circle cx="17" cy="9" r="2.5"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6M15 14.5c3 0 6 2 6 5.5"/>', users: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.4 3.6-8 8-8s8 3.6 8 8"/>',
    roles: '<path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6z"/>', trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
    server: '<rect x="3" y="4" width="18" height="7" rx="1"/><rect x="3" y="13" width="18" height="7" rx="1"/><path d="M7 7.5h.01M7 16.5h.01"/>', audit: '<path d="M6 3h9l4 4v14H6z"/><path d="M9 12h7M9 16h7M9 8h3"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/>',
    bell: '<path d="M6 16V11a6 6 0 0112 0v5l2 2H4z"/><path d="M10 20a2 2 0 004 0"/>', search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>' };
  const svg = (k) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[k]}</svg>`;
  const WS = ['teams', 'users', 'roles', 'trash', 'server', 'settings', 'audit'].filter((t) => tabs.includes(t));
  const BINS = [['Footage', ['shoots', 'projects', 'clients']], ['Production', ['board', 'schedule', 'deliveries']], ['Workspace', WS]];
  // One band ink per section (the sidebar tile); workspace pages share the grey tile.
  const BAND = { shoots: '#e9f53b', projects: '#3be0ff', clients: '#ff4fa3', board: '#9cf06b', schedule: '#7ee7d0', deliveries: '#b9a7ff', bell: '#ffcf5c' };
  const tile = (k) => `<span class="tile" style="background:${BAND[k] || '#e0e0e0'}">${svg(k)}</span>`;
  const btn = (t) => `<button data-page="${t}" ${t === page ? 'aria-current="page"' : ''}>${ICONS[t] ? tile(t) : ''}<span>${LABELS[t] || t[0].toUpperCase() + t.slice(1)}</span></button>`;
  app.innerHTML = `<div class="shell"><aside class="rail"><a class="brand" href="#/shoots">${ws.logo ? `<img src="${esc(ws.logo)}" alt="">` : `<span class="mark" aria-hidden="true">${esc((ws.name || 'H')[0])}</span>`}<strong>${esc(ws.name || 'Hangar')}</strong></a>
    <form class="find" id="findForm" role="search"><input name="q" type="search" placeholder="Search shoots, clips, notes" aria-label="Search shoots, clips and notes" value="${esc(page === 'search' ? query.get('q') || '' : '')}"></form>
    <nav aria-label="Main">${BINS.filter(([, l]) => l.length).map(([h, l]) => `<div class="group"><span class="label">${h}</span>${l.map(btn).join('')}</div>`).join('')}</nav>
    <div class="foot"><button data-page="activity" ${page === 'activity' ? 'aria-current="page"' : ''} aria-label="Activity${unread ? `, ${unread} unread` : ''}">${tile('bell')}<span>Activity</span>${unread ? `<span class="badge n">${unread > 9 ? '9+' : unread}</span>` : ''}</button>
      <button data-page="account" ${page === 'account' ? 'aria-current="page"' : ''}><span class="ini">${initials(me.user.name || me.user.email)}</span><span>${esc(me.user.name || me.user.email)}</span></button>
      <button class="out" id="signout"><span class="tile" style="background:none"></span><span>Sign out</span></button></div></aside>
    <div class="sheet"><main id="main"><p class="dim">Loading</p></main></div></div>`;
  if (wizardActive()) { $('.rail nav').style.display = 'none'; $('#main').innerHTML = await wizard(); return; }
  afterRender = null;
  $('#main').innerHTML = await pages[page]();
  afterRender?.();
}

document.addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  const d = b.dataset;
  if (d.page) { if (!me.user.mustChangePassword) go(d.page); return; }
  if (d.sgroup) return go('settings/' + d.sgroup);
  if (b.id === 'testMail') { const m = $('#testMsg'); m.textContent = 'Sending';
    return api('/api/admin/settings/email/test', { method: 'POST' }).then((r) => { m.textContent = `Sent to ${r.to} with ${({ postmark: 'Postmark', smtp: 'your SMTP server' })[r.provider] || r.provider}.`; }, (err) => { m.textContent = err.message; }); }
  if (b.id === 'wizRecheck') return render();
  if (b.id === 'wizLater') { sessionStorage.setItem('hangar.setupLater', '1'); return render(); }
  if (b.id === 'wizResume') { sessionStorage.removeItem('hangar.setupLater'); return render(); }
  if (b.id === 'wizBack') return wizardStep(WIZARD[WIZARD.findIndex((w) => w.id === setup.step) - 1].id).catch((err) => notice(err.message));
  if (b.id === 'wizFinish') return act(async () => { await api('/api/setup', { method: 'POST', json: { completed: true } }); });
  if (b.id === 'signout') return act(async () => { await api('/api/devices/' + me.devices.find((x) => x.current)?.id, { method: 'DELETE' }).catch(() => {}); signOut(); });
  if (d.rename) { const s = data.shoots.find((x) => x.id === d.rename);
    return form('Edit shoot', [{ key: 'name', label: 'Name', value: s.name, full: true }, { key: 'tags', label: 'Tags (comma separated)', value: s.tags.join(', '), full: true },
      { key: 'notes', label: 'Notes', type: 'textarea', value: s.notes, full: true }]).then((v) => v && act(() =>
      api('/api/shoots/' + s.id, { method: 'PATCH', json: { name: v.name, notes: v.notes, tags: v.tags.split(',').map((t) => t.trim()).filter(Boolean) } }))); }
  const projectForm = (p = {}) => form(p.id ? 'Edit project' : 'New project', [
    { key: 'name', label: 'Name', value: p.name, required: true, full: true },
    { key: 'teamId', label: 'Team', type: 'select', options: options(managedTeams(), p.teamId) },
    { key: 'clientId', label: 'Client', type: 'select', options: options(data.clients, p.clientId, 'No client') },
    { key: 'status', label: 'Status', type: 'select', options: STATUSES.map((s) => `<option value="${s}" ${s === p.status ? 'selected' : ''}>${cap(s)}</option>`).join('') },
    { key: 'color', label: 'Colour', type: 'color', value: p.color || '#24476B' },
    { key: 'startsOn', label: 'Starts', type: 'date', value: p.startsOn }, { key: 'dueOn', label: 'Due', type: 'date', value: p.dueOn },
    { key: 'description', label: 'Description', type: 'textarea', value: p.description, full: true }]).then((v) => v && act(() =>
      api(p.id ? '/api/projects/' + p.id : '/api/projects', { method: p.id ? 'PATCH' : 'POST',
        json: { ...v, clientId: v.clientId || null, startsOn: v.startsOn || null, dueOn: v.dueOn || null } })));
  if (b.id === 'newProject') return projectForm();
  if (d.project) return projectForm(data.projects.find((x) => x.id === d.project));
  if (d.delproject) return confirmDel('this project (its shoots go back to the Inbox)').then((ok) => ok && act(() => api('/api/projects/' + d.delproject, { method: 'DELETE' })));
  const clientForm = (c = {}) => form(c.id ? 'Edit client' : 'New client', [
    { key: 'name', label: 'Name', value: c.name, required: true, full: true }, { key: 'contact', label: 'Contact person', value: c.contact },
    { key: 'email', label: 'Email', type: 'email', value: c.email }, { key: 'phone', label: 'Phone', value: c.phone },
    { key: 'teamId', label: 'Team', type: 'select', options: options(managedTeams(), c.teamId, isAdmin() ? 'All teams' : undefined) },
    { key: 'notes', label: 'Notes', type: 'textarea', value: c.notes, full: true }]).then((v) => v && act(() =>
      api(c.id ? '/api/clients/' + c.id : '/api/clients', { method: c.id ? 'PATCH' : 'POST', json: { ...v, teamId: v.teamId || null } })));
  if (b.id === 'newClient') return clientForm();
  if (d.client) return clientForm(data.clients.find((x) => x.id === d.client));
  if (d.delclient) return confirmDel('this client').then((ok) => ok && act(() => api('/api/clients/' + d.delclient, { method: 'DELETE' })));
  if (b.id === 'newTeam' || d.team) { const t = data.teams.find((x) => x.id === d.team) || {};
    return form(t.id ? 'Rename team' : 'New team', [{ key: 'name', label: 'Name', value: t.name, required: true }, { key: 'color', label: 'Colour', type: 'color', value: t.color || '#24476B' }])
      .then((v) => v && act(() => api(t.id ? '/api/teams/' + t.id : '/api/teams', { method: t.id ? 'PATCH' : 'POST', json: v }))); }
  if (d.delteam) return confirmDel('this team').then((ok) => ok && act(() => api('/api/teams/' + d.delteam, { method: 'DELETE' })));
  if (d.addmember) { const t = data.teams.find((x) => x.id === d.addmember), inTeam = new Set(t.members.map((m) => m.userId));
    const people = data.users.filter((u) => !inTeam.has(u.id) && u.active !== false);
    if (!people.length) return notice(isAdmin() ? 'Everyone is already in this team. Create users on the Users page.' : 'Ask an admin to create the account first.', 'No one left to add');
    return form('Add person to ' + t.name, [{ key: 'userId', label: 'Person', type: 'select', options: options(people) },
      { key: 'role', label: 'Role', type: 'select', options: roleOptions('editor') }], 'Add')
      .then((v) => v && act(() => api(`/api/teams/${t.id}/members/${v.userId}`, { method: 'PUT', json: { role: v.role } }))); }
  if (d.removemember) { const [t, u] = d.removemember.split('|'); return act(() => api(`/api/teams/${t}/members/${u}`, { method: 'DELETE' })); }
  if (b.id === 'newUser' || d.user) { const u = data.users.find((x) => x.id === d.user) || {};
    return form(u.id ? 'Edit person' : 'New person', [{ key: 'name', label: 'Name', value: u.name }, { key: 'email', label: 'Email', type: 'email', value: u.email, required: true },
      { key: 'role', label: 'Role', type: 'select', options: ['member', 'admin'].map((r) => `<option value="${r}" ${r === u.role ? 'selected' : ''}>${cap(r)}</option>`).join('') },
      { key: 'accessUntil', label: 'Access ends (optional)', type: 'date', value: u.accessUntil || '' },
      ...(u.id ? [{ key: 'active', label: 'Status', type: 'select', options: `<option value="1" ${u.active ? 'selected' : ''}>Active</option><option value="0" ${u.active ? '' : 'selected'}>Deactivated</option>` }] : []),
      { key: 'password', label: u.id ? 'New password (leave empty to keep)' : 'Temporary password (10+ characters)', type: 'password', required: !u.id, full: true }])
      .then((v) => v && act(() => { const json = { name: v.name, email: v.email, role: v.role, ...(v.password ? { password: v.password } : {}), ...(u.id ? { active: v.active === '1' } : {}) };
        return api(u.id ? '/api/users/' + u.id : '/api/users', { method: u.id ? 'PATCH' : 'POST', json })
          .then((out) => (u.id || v.accessUntil) && api('/api/users/' + out.id, { method: 'PATCH', json: { accessUntil: v.accessUntil || null } })); })); }
  if (d.delshoot) { const s = data.shoots.find((x) => x.id === d.delshoot);
    return ask(`Move "${s.name}" with all ${s.assetCount} clips to the Trash? It disappears from every app and can be restored from the Trash.`).then((ok) => ok && act(() => api('/api/shoots/' + s.id, { method: 'DELETE' }))); }
  if (d.restore) return act(() => api(`/api/trash/${d.restore}/restore`, { method: 'POST' }));
  if (d.purge) return confirmDel('these files permanently from the server').then((ok) => ok && act(() => api('/api/trash/' + d.purge, { method: 'DELETE' })));
  if (d.deluser) return confirmDel('this user').then((ok) => ok && act(() => api('/api/users/' + d.deluser, { method: 'DELETE' })));
  if (d.device) return act(() => api('/api/devices/' + d.device, { method: 'DELETE' }));
  const roleForm = (r = {}) => form(r.id ? 'Edit role' : 'New role', [{ key: 'name', label: 'Name', value: r.name, required: true, full: true },
    ...(r.id ? [] : [{ key: 'from', label: 'Start from', type: 'select', options: rolesData.roles.map((x) => `<option value="${esc(x.id)}" ${x.id === 'editor' ? 'selected' : ''}>${esc(x.name)}</option>`).join('') }]),
    { key: 'base', label: 'Shown in the apps as', type: 'select', options: TEAM_ROLES.map((b) => `<option value="${b}" ${b === (r.base || 'editor') ? 'selected' : ''}>${cap(b)}</option>`).join('') }], r.id ? 'Save' : 'Create');
  if (b.id === 'newRole') return roleForm().then((v) => v && act(() => api('/api/roles', { method: 'POST', json: { name: v.name, base: v.base, perms: rolesData.roles.find((x) => x.id === v.from).perms } })));
  if (d.editrole) { const r = rolesData.roles.find((x) => x.id === d.editrole); return roleForm(r).then((v) => v && act(() => api('/api/roles/' + r.id, { method: 'PATCH', json: v }))); }
  if (d.delrole) return ask('Delete this role? Its people keep their base role.').then((ok) => ok && act(() => api('/api/roles/' + d.delrole, { method: 'DELETE' })));
  if (d.portallink) return api(`/api/clients/${d.portallink}/portal-link`, { method: 'POST' }).then((r) => { b.textContent = 'Sent to ' + r.to; b.disabled = true; }, (err) => notice(err.message));
  if (d.revoke) return ask('Revoke this token? Assistants using it lose access at once.').then((ok) => ok && act(() => api('/api/devices/' + d.revoke, { method: 'DELETE' })));
  if (d.copy) { const el = $(d.copy); navigator.clipboard.writeText(el.value).then(() => { b.textContent = 'Copied'; setTimeout(() => { b.textContent = 'Copy'; }, 1500); }); return; }
  if (d.retryjob) return act(() => api(`/api/admin/jobs/${d.retryjob}/retry`, { method: 'POST' }));
  if (b.id === 'retryAll') return act(() => api('/api/admin/jobs/retry', { method: 'POST' }));
  if (b.id === 'clearJobs') return act(() => api('/api/admin/jobs', { method: 'DELETE' }));
  if (b.id === 'newToken') return form('New token for an AI assistant', [{ key: 'name', label: 'Name', value: 'Claude Desktop', required: true, full: true }], 'Create').then((v) => v && api('/api/me/tokens', { method: 'POST', json: v }).then((t) => {
    $('#dlgForm').innerHTML = `<h2>Token for ${esc(t.name)}</h2><p class="lede">Copy it now. Hangar shows it only once. Paste it into the MCP client as a bearer token (Authorization: Bearer …).</p>
      <div style="display:flex;gap:8px"><input readonly id="newTok" value="${esc(t.token)}" style="flex:1"><button type="button" class="btn" data-copy="#newTok">Copy</button></div><div class="actions"><button class="btn primary" value="ok">Done</button></div>`;
    $('#dlg').onclose = () => render(); $('#dlg').showModal();
  }, (err) => notice(err.message)));
});
document.addEventListener('change', (e) => {
  const d = e.target.dataset;
  if (d.shoot) act(() => api('/api/shoots/' + d.shoot, { method: 'PATCH', json: { projectId: e.target.value || null } }));
  if (d.portal) act(() => api('/api/clients/' + d.portal, { method: 'PATCH', json: { portal: e.target.checked } }));
  if (d.roleperm) { const [id] = d.roleperm.split('|'), r = rolesData.roles.find((x) => x.id === id);
    const perms = [...document.querySelectorAll(`[data-roleperm^="${CSS.escape(id)}|"]`)].filter((x) => x.checked).map((x) => x.dataset.roleperm.split('|')[1]);
    act(() => api('/api/roles/' + r.id, { method: 'PATCH', json: { perms } })); }
  if (d.memberrole) { const [t, u] = d.memberrole.split('|'); act(() => api(`/api/teams/${t}/members/${u}`, { method: 'PUT', json: { role: e.target.value } })); }
});
document.addEventListener('change', (e) => {
  if (!e.target.dataset || !('logo' in e.target.dataset) || !e.target.files[0]) return;
  const r = new FileReader(); r.onload = () => { e.target.form.querySelector('[name="workspace.logo"]').value = r.result; }; r.readAsDataURL(e.target.files[0]);
});
document.addEventListener('submit', async (e) => {
  if (e.target.id === 'settingsForm') { e.preventDefault(); if (await saveSettings(e.target, $('#settingsMsg'))) render(); return; }
  if (e.target.id === 'wizForm') {
    e.preventDefault();
    const f = e.target, msg = $('#wizMsg'), v = Object.fromEntries(new FormData(f));
    if (!await saveSettings(f, msg)) return;
    try {
      if (v._team) { const t = await api('/api/teams', { method: 'POST', json: { name: v._team } });
        if (v._project) await api('/api/projects', { method: 'POST', json: { name: v._project, teamId: t.id } }); await load(); }
      else if (v._project && data.teams[0]) { await api('/api/projects', { method: 'POST', json: { name: v._project, teamId: data.teams[0].id } }); await load(); }
      await wizardStep(WIZARD[WIZARD.findIndex((w) => w.id === setup.step) + 1].id);
    } catch (err) { msg.textContent = err.message; }
    return;
  }
  if (e.target.id !== 'accountForm') return;
  e.preventDefault();
  const v = Object.fromEntries(new FormData(e.target)), json = { name: v.name };
  if (v.email !== me.user.email) json.email = v.email;
  if (v.password) json.password = v.password;
  if (json.email || json.password) json.currentPassword = v.currentPassword;
  try { await api('/api/me', { method: 'PATCH', json }); await load(); $('#accountMsg').textContent = 'Saved.'; if (!me.user.mustChangePassword) render(); }
  catch (err) { $('#accountMsg').textContent = err.message; }
});
