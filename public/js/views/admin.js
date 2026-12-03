// Admin & Configuration (features doc §10, §6). Admin only.
import { CONFIG } from '../config.js';
import { db, COLLECTIONS, resetDemo } from '../data.js';
import {
  html, raw, mount, on, $, $$, icon, openModal, formDialog, confirmDialog, readForm, options, userOptions,
  toast, errorToast, userName, roleLabels, empty, has,
} from '../ui.js';
import { audit, setLeave, generateNow, runSchedulerNow } from '../services.js';
import { ROLES, DEFAULT_SETTINGS, EXTERNAL_ROLES, accessUntilMs } from '../shared/defaults.js';
import { TEAM_USERS, TEAM_HEADS } from '../shared/seed.js';
import { renderTemplate } from '../shared/automation.js';
import { readExcel, exportExcel } from '../excel.js';
import { fmt, fmtDateTime, todayIST, isValidDate, dow, ymd, addDays } from '../shared/dates.js';

const TABS = [
  ['users', 'Users & roles', 'users'],
  ['masters', 'Master lists', 'list-bullets'],
  ['calendar', 'Holidays & FY', 'calendar-blank'],
  ['reminders', 'Reminders & escalations', 'bell-ringing'],
  ['templates', 'Notification templates', 'envelope-simple'],
  ['scheduler', 'Scheduler & logs', 'clock'],
  ['data', 'Data', 'database'],
];
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const RECIPS = [['owner', 'Owner'], ['reviewer', 'Reviewer'], ['lead', 'Team Lead(s)'], ['head', 'Escalation heads'], ['admin', 'Admins']];
const TPL_LABELS = { reminder: 'Reminder', escalation: 'Escalation (overdue)', review: 'Waiting for review', assigned: 'Assigned', completed: 'Step completed', rejected: 'Sent back', digest: 'Daily digest', weekly: 'Weekly summary' };

// module-level view state (survives re-renders)
const state = { calYear: null, tplKey: 'reminder', lastRun: null, simDate: '', logLimit: 200, userFilter: 'all' };

// ------------------------------------------------------------------ helpers
async function saveSettings(changes, summary) {
  const before = db.settings();
  await db.put('settings', { ...before, ...changes, id: 'global' });
  const b = {}, a = {};
  Object.keys(changes).forEach(k => { b[k] = before[k] ?? null; a[k] = changes[k]; });
  await audit('settings', 'settings', 'global', summary, { before: b, after: a });
  toast('Saved');
}
const parseDays = s => [...new Set(String(s || '').split(/[,\s;]+/).filter(x => x !== '').map(Number).filter(n => Number.isFinite(n) && n >= 0))].sort((a, b) => b - a);
const ladderText = rows => (rows || []).map(r => `+${r.after}d → ${r.to.join(', ')}`).join(' · ') || '—';
const chk = b => (b ? raw('checked') : '');

function escRow(r = { after: 1, to: ['owner'] }) {
  return html`<div class="esc-row" data-esc>
    <label class="fld esc-after"><span>Days overdue</span><input type="number" min="0" data-after value="${r.after}"></label>
    <div class="esc-to">${RECIPS.map(([k, l]) => html`<label class="check"><input type="checkbox" data-to="${k}" ${chk(r.to?.includes(k))}> ${l}</label>`)}</div>
    <button type="button" class="icon-btn sm" data-act="rm-esc" aria-label="Remove step">${icon('trash')}</button>
  </div>`;
}
function escEditor(rows) {
  return html`<div data-esc-box><div data-esc-list>${(rows || []).map(r => escRow(r))}</div>
    <button type="button" class="btn ghost sm" data-act="add-esc">${icon('plus')} Add step</button></div>`;
}
function readEsc(box) {
  return $$('[data-esc]', box).map(r => ({ after: Number($('[data-after]', r).value || 0), to: $$('[data-to]:checked', r).map(c => c.dataset.to) }))
    .filter(r => r.to.length).sort((a, b) => a.after - b.after);
}
function bindEsc(root) {
  on(root, 'click', '[data-act=add-esc]', (e, b) => b.closest('[data-esc-box]').querySelector('[data-esc-list]').insertAdjacentHTML('beforeend', escRow().s));
  on(root, 'click', '[data-act=rm-esc]', (e, b) => b.closest('[data-esc]').remove());
}

// ------------------------------------------------------------------ render
export async function render(el, params = []) {
  if (!has('admin')) { mount(el, html`<div class="page">${empty('Admins only. Ask an Admin if you need a setting changed.', 'lock')}</div>`); return; }
  const tab = TABS.some(t => t[0] === params[0]) ? params[0] : 'users';
  const body = { users: usersTab, masters: mastersTab, calendar: calendarTab, reminders: remindersTab, templates: templatesTab, scheduler: schedulerTab, data: dataTab }[tab]();
  mount(el, html`<div class="page admin-page">
    <div class="page-head"><div><div class="eyebrow">Admin</div><h1>Admin & settings</h1>
      <div class="sub">Users, master lists, holiday calendar, reminders and notifications – all configurable without code.</div></div></div>
    <div class="tabs">${TABS.map(([k, l, ic]) => html`<a class="tab ${k === tab ? 'active' : ''}" href="#/admin/${k}">${icon(ic)} ${l}</a>`)}</div>
    ${body}
  </div>`);
  const page = el.firstElementChild;
  bindEsc(page);
  ({ users: bindUsers, masters: bindMasters, calendar: bindCalendar, reminders: bindReminders, templates: bindTemplates, scheduler: bindScheduler, data: bindData })[tab](page);
}

// ================================================================== USERS
const domainOf = email => String(email || '').toLowerCase().split('@')[1] || '';
const isInternalEmail = (email, s = db.settings()) => (s.internalDomains || []).map(d => d.toLowerCase()).includes(domainOf(email));

function accessCell(u, t) {
  if (!u.external) return html`<span class="badge tone-blue">${icon('buildings')} OneInsure</span>`;
  const exp = u.accessUntil && u.accessUntil < t;
  return html`<span class="badge tone-amber">${icon('globe-hemisphere-east')} External</span>
    <span class="sub">${u.organisation || '—'}</span>
    <span class="sub ${exp ? 'doc-miss' : ''}">${u.accessUntil ? (exp ? `Access ended ${fmt(u.accessUntil)}` : `Access until ${fmt(u.accessUntil)}`) : 'No end date'}</span>`;
}

function usersTab() {
  const s = db.settings();
  const t = todayIST();
  const all = db.all('users');
  const nExt = all.filter(u => u.external).length;
  const f = state.userFilter || 'all';
  const users = all.filter(u => f === 'all' || (f === 'external' ? u.external : !u.external))
    .sort((a, b) => (a.active === false) - (b.active === false) || (!!a.external - !!b.external) || a.name.localeCompare(b.name));
  const missingTeam = TEAM_USERS.filter(m => !db.get('users', m.id));
  return html`<div class="card">
    <div class="card-head"><h2>Users & roles</h2>
      <div class="row">
        ${missingTeam.length ? html`<button class="btn ghost sm" data-act="add-team" title="${missingTeam.map(m => m.name).join(', ')}">${icon('users-three')} Add OneInsure team (${missingTeam.length})</button>` : ''}
        <button class="btn ghost sm" data-act="add-external">${icon('globe-hemisphere-east')} Add external user</button>
        <button class="btn primary sm" data-act="add-user">${icon('user-plus')} Add user</button>
      </div></div>
    <div class="card-body" style="padding-bottom:0"><div class="tabs sub-tabs" role="tablist">
      ${[['all', `All (${all.length})`], ['internal', `OneInsure (${all.length - nExt})`], ['external', `External (${nExt})`]].map(([k, l]) =>
        html`<button class="tab ${f === k ? 'active' : ''}" data-act="user-filter" data-f="${k}" role="tab" aria-selected="${f === k}">${l}</button>`)}
    </div></div>
    <div class="card-body flush table-wrap"><table class="table responsive">
      <thead><tr><th>Name</th><th>Email</th><th>Access</th><th>Roles</th><th>Backup</th><th>Leave</th><th>Escalation head</th><th>Status</th><th></th></tr></thead>
      <tbody>${users.length ? users.map(u => html`<tr>
        <td class="title"><b>${u.name}</b>${u.title ? html`<span class="sub">${u.title}</span>` : ''}</td>
        <td>${u.email || '—'}${u.notifyEmail === false ? html`<span class="sub">Email notifications off</span>` : ''}${u.notifyPush === false ? html`<span class="sub">Push off</span>` : ''}</td>
        <td>${accessCell(u, t)}</td>
        <td>${roleLabels(u.roles)}</td>
        <td>${u.backupId ? userName(u.backupId) : html`<span class="muted">—</span>`}</td>
        <td>${(u.leave || []).filter(l => l.to >= t).length ? (u.leave || []).map((l, i) => l.to >= t ? html`<span class="chip">${fmt(l.from)} – ${fmt(l.to)}<button data-act="rm-leave" data-id="${u.id}" data-i="${i}" title="Remove">${icon('x')}</button></span> ` : '') : html`<span class="muted">—</span>`}</td>
        <td>${u.external ? html`<span class="muted">—</span>` : html`<label class="check"><input type="checkbox" data-act="head" data-id="${u.id}" ${chk((s.headUserIds || []).includes(u.id))}> Head</label>`}</td>
        <td>${u.active === false ? html`<span class="badge tone-grey">Inactive</span>` : u.external && u.accessUntil && u.accessUntil < t ? html`<span class="badge tone-red">Expired</span>` : html`<span class="badge tone-green">Active</span>`}</td>
        <td class="nowrap right">
          <button class="btn ghost sm" data-act="edit-user" data-id="${u.id}">${icon('pencil-simple')} Edit</button>
          ${u.external ? '' : html`<button class="btn ghost sm" data-act="leave" data-id="${u.id}">${icon('airplane-takeoff')} Out of office</button>`}
          <button class="btn ghost sm" data-act="toggle-user" data-id="${u.id}">${u.active === false ? 'Activate' : 'Deactivate'}</button>
        </td></tr>`) : html`<tr><td colspan="9">${empty(f === 'external' ? 'No external users yet. Add auditors, consultants or CA firms who need to work on specific tasks.' : 'No users.', 'users')}</td></tr>`}</tbody></table></div></div>
  <div class="alert alert-info mt16">${icon('info')}<div>One person can hold several roles (e.g. Team Lead + Reviewer). Users are deactivated, never deleted, so the audit trail stays intact.
    <b>Escalation heads</b> receive the last step of escalation ladders that name “Escalation heads” (e.g. COO / Principal Officer).
    <b>External users</b> (auditors, consultants, CA firms – anyone outside ${(s.internalDomains || []).map(d => '@' + d).join(', ')}) can be made a maker or reviewer.
    They only see My Tasks and the tasks assigned to them – never the dashboard, other obligations, reports or the audit trail – and their access stops on the end date.
    ${CONFIG.mode === 'firebase' ? ' Everyone signs in with the Google account or email address entered here (external users usually use the email link).' : ''}</div></div>`;
}

function userModal(u, { external = false } = {}) {
  const isNew = !u;
  const s = db.settings();
  u = u || { roles: ['member'], active: true, notifyEmail: true, external, accessUntil: external ? addDays(todayIST(), s.externalDefaultDays || 90) : null };
  const lockEmail = !isNew && CONFIG.mode === 'firebase';
  const domains = (s.internalDomains || []).map(d => '@' + d).join(', ');
  openModal({
    title: isNew ? (u.external ? 'Add external user' : 'Add user') : `Edit ${u.name}`,
    body: html`<form class="form">
      <fieldset><legend>Type</legend><div class="chips">
        <label class="check"><input type="radio" name="kind" value="internal" ${chk(!u.external)}> OneInsure staff <span class="muted small">(${domains})</span></label>
        <label class="check"><input type="radio" name="kind" value="external" ${chk(u.external)}> External – auditor, consultant, CA firm…</label>
      </div></fieldset>
      <div class="fld-row">
        <label class="fld"><span>Name<em>*</em></span><input name="name" required autocomplete="name" value="${u.name || ''}"></label>
        <label class="fld"><span>Title</span><input name="title" value="${u.title || ''}" placeholder="e.g. Statutory Auditor"></label>
      </div>
      <label class="fld"><span>Email<em>*</em></span><input name="email" type="email" required autocomplete="email" value="${u.email || ''}" ${lockEmail ? raw('readonly') : ''}>
        <small class="help" data-email-help>${lockEmail ? 'The email is the sign-in identity and cannot be changed. Deactivate and add a new user instead.' : ''}</small></label>
      <div class="fld-row" data-ext-only ${u.external ? '' : raw('hidden')}>
        <label class="fld"><span>Organisation<em>*</em></span><input name="organisation" value="${u.organisation || ''}" placeholder="e.g. ABC & Co, Chartered Accountants"></label>
        <label class="fld"><span>Access until</span><input name="accessUntil" type="date" value="${u.accessUntil || ''}">
          <small class="help">Sign-in stops after this date. Leave blank for no end date.</small></label>
      </div>
      <fieldset><legend>Roles</legend><div class="chips">${ROLES.map(r => html`<label class="check" data-role="${r.key}"><input type="checkbox" name="roles" value="${r.key}" ${chk(u.roles?.includes(r.key))}> ${r.label}</label>`)}</div>
        <small class="help" data-ext-only ${u.external ? '' : raw('hidden')}>External users can be a maker (Member) or a checker (Reviewer) only.</small></fieldset>
      <label class="fld" data-int-only ${u.external ? raw('hidden') : ''}><span>Backup person (for out-of-office)</span><select name="backupId">${userOptions(u.backupId, { blank: 'None', filter: x => x.id !== u.id && !x.external })}</select></label>
      <label class="check"><input type="checkbox" name="notifyEmail" ${chk(u.notifyEmail !== false)}> Send email notifications</label>
      <label class="check"><input type="checkbox" name="notifyPush" ${chk(u.notifyPush !== false)}> Send push notifications (on devices where the user turned push on)</label>
      <label class="check"><input type="checkbox" name="active" ${chk(u.active !== false)}> Active</label>
    </form>`,
    onMount(root) {
      const form = $('form', root);
      const sync = () => {
        const ext = form.kind.value === 'external';
        $$('[data-ext-only]', root).forEach(x => { x.hidden = !ext; });
        $$('[data-int-only]', root).forEach(x => { x.hidden = ext; });
        form.organisation.required = ext;
        $$('[data-role]', root).forEach(l => {
          const ok = !ext || EXTERNAL_ROLES.includes(l.dataset.role);
          const cb = l.querySelector('input'); cb.disabled = !ok; if (!ok) cb.checked = false;
          l.classList.toggle('muted', !ok);
        });
        if (ext && !$$('[name=roles]:checked', root).length) form.querySelector('[name=roles][value=member]').checked = true;
      };
      // Inline, on-blur check that the email matches the chosen type
      const checkEmail = () => {
        const help = $('[data-email-help]', root);
        if (lockEmail || !form.email.value) return;
        const internal = isInternalEmail(form.email.value, s);
        const ext = form.kind.value === 'external';
        const msg = !ext && !internal ? `Not a OneInsure address (${domains}). Choose “External” for people outside OneInsure.`
          : ext && internal ? 'This is a OneInsure address – choose “OneInsure staff” instead.' : '';
        help.textContent = msg; help.classList.toggle('doc-miss', !!msg);
        form.email.setAttribute('aria-invalid', msg ? 'true' : 'false');
      };
      form.addEventListener('change', e => { if (e.target.name === 'kind') { sync(); checkEmail(); } });
      form.email.addEventListener('blur', checkEmail);
      sync();
    },
    actions: [{ label: 'Cancel' }, {
      label: 'Save', kind: 'primary', onClick: async (close, root) => {
        const form = $('form', root);
        if (!form.reportValidity()) return false;
        const v = readForm(form);
        const ext = v.kind === 'external';
        const roles = [].concat(v.roles || []).filter(r => !ext || EXTERNAL_ROLES.includes(r));
        if (!roles.length) throw new Error('Choose at least one role');
        const email = String(v.email).toLowerCase();
        if (!lockEmail && !ext && !isInternalEmail(email, s)) throw new Error(`${email} is not a OneInsure address (${domains}). Add them as an external user instead.`);
        if (!lockEmail && ext && isInternalEmail(email, s)) throw new Error(`${email} is a OneInsure address – add them as OneInsure staff.`);
        if (ext && v.accessUntil && !isValidDate(v.accessUntil)) throw new Error('Access-until date is not valid');
        const dup = db.all('users').find(x => (x.email || '').toLowerCase() === email && x.id !== u.id);
        if (dup) throw new Error(`${dup.name} already uses this email`);
        const doc = {
          ...u, name: v.name, title: v.title, email, roles, notifyEmail: !!v.notifyEmail, notifyPush: !!v.notifyPush, active: !!v.active,
          external: ext,
          organisation: ext ? v.organisation : null,
          accessUntil: ext ? (v.accessUntil || null) : null,
          accessUntilMs: ext ? accessUntilMs(v.accessUntil) : 0,
          backupId: ext ? null : (v.backupId || null),
        };
        if (isNew) doc.id = email; // user IDs are the lower-case email (matches the security rules)
        await db.put('users', doc);
        if (ext && (s.headUserIds || []).includes(doc.id)) await saveSettings({ headUserIds: s.headUserIds.filter(x => x !== doc.id) }, `Removed ${doc.name} from escalation heads (external)`);
        const kind = ext ? `external user (${doc.organisation}${doc.accessUntil ? `, until ${fmt(doc.accessUntil)}` : ''})` : 'user';
        await audit(isNew ? 'user_created' : 'user_edited', 'user', doc.id, `${isNew ? 'Added' : 'Edited'} ${kind} ${doc.name} (${roleLabels(roles)})`,
          isNew ? {} : { before: { roles: u.roles, active: u.active, backupId: u.backupId, external: !!u.external, accessUntil: u.accessUntil || null }, after: { roles, active: doc.active, backupId: doc.backupId, external: ext, accessUntil: doc.accessUntil } });
        toast('User saved');
      },
    }],
  });
}

async function addTeam() {
  const missing = TEAM_USERS.filter(m => !db.get('users', m.id));
  if (!missing.length) return;
  if (!(await confirmDialog('Add OneInsure team', `Add ${missing.length} user(s): ${missing.map(m => `${m.name} (${m.title})`).join(', ')}?`, { okLabel: 'Add users' }))) return;
  await db.batch(missing.map(m => ({ col: 'users', doc: { ...m, notifyEmail: true } })));
  const s = db.settings();
  const heads = [...new Set([...(s.headUserIds || []), ...TEAM_HEADS])];
  if (heads.length !== (s.headUserIds || []).length) await saveSettings({ headUserIds: heads }, 'Set escalation heads for the OneInsure team');
  await audit('user_created', 'user', '-', `Added the OneInsure team: ${missing.map(m => m.name).join(', ')}`);
  toast(`${missing.length} user(s) added`);
}

function bindUsers(page) {
  on(page, 'click', '[data-act=add-user]', () => userModal(null));
  on(page, 'click', '[data-act=add-external]', () => userModal(null, { external: true }));
  on(page, 'click', '[data-act=add-team]', () => addTeam().catch(errorToast));
  on(page, 'click', '[data-act=user-filter]', (e, b) => { state.userFilter = b.dataset.f; render(page.parentElement, ['users']); });
  on(page, 'click', '[data-act=edit-user]', (e, b) => userModal(db.get('users', b.dataset.id)));
  on(page, 'click', '[data-act=toggle-user]', async (e, b) => {
    const u = db.get('users', b.dataset.id);
    const act = u.active === false;
    if (!act) {
      const open = db.where('tasks', t => t.ownerId === u.id && !['done', 'na'].includes(t.status)).length;
      if (!await confirmDialog('Deactivate user', `${u.name} will lose access.${open ? ` They still own ${open} open task(s) – reassign them from the Compliance Tracker.` : ''}`, { okLabel: 'Deactivate', danger: true })) return;
    }
    try {
      await db.patch('users', u.id, { active: act });
      await audit('user_edited', 'user', u.id, `${act ? 'Activated' : 'Deactivated'} ${u.name}`, { before: { active: !act }, after: { active: act } });
      toast(act ? 'Activated' : 'Deactivated');
    } catch (err) { errorToast(err); }
  });
  on(page, 'change', '[data-act=head]', async (e, c) => {
    const ids = new Set(db.settings().headUserIds || []);
    c.checked ? ids.add(c.dataset.id) : ids.delete(c.dataset.id);
    try { await saveSettings({ headUserIds: [...ids] }, `${c.checked ? 'Added' : 'Removed'} ${userName(c.dataset.id)} as escalation head`); } catch (err) { errorToast(err); }
  });
  on(page, 'click', '[data-act=leave]', async (e, b) => {
    const u = db.get('users', b.dataset.id);
    const v = await formDialog(`Out of office – ${u.name}`, [
      { name: 'from', label: 'From', type: 'date', required: true, value: todayIST() },
      { name: 'to', label: 'To', type: 'date', required: true },
      { name: 'backupId', label: 'Backup person', type: 'select', required: true, options: userOptions(u.backupId, { filter: x => x.id !== u.id && !x.roles?.every(r => r === 'viewer') }) },
    ], { okLabel: 'Save & move tasks', intro: 'Open tasks of this person that fall due during the leave are reassigned to the backup (with history kept).' });
    if (!v) return;
    if (v.to < v.from) return errorToast(new Error('“To” date is before “From” date'));
    try { const n = await setLeave(u, v.from, v.to, v.backupId); toast(`Leave saved. ${n} task(s) moved to ${userName(v.backupId)}.`); } catch (err) { errorToast(err); }
  });
  on(page, 'click', '[data-act=rm-leave]', async (e, b) => {
    const u = db.get('users', b.dataset.id);
    const i = Number(b.dataset.i);
    const l = u.leave[i];
    if (!await confirmDialog('Remove leave', `Remove leave ${fmt(l.from)} – ${fmt(l.to)} for ${u.name}? Tasks already moved stay with the backup.`, { okLabel: 'Remove' })) return;
    await db.patch('users', u.id, { leave: u.leave.filter((_, j) => j !== i) });
    await audit('leave', 'user', u.id, `Removed leave ${fmt(l.from)} – ${fmt(l.to)} for ${u.name}`);
  });
}

// ================================================================== MASTERS
function listCard(key, title, obField, hint) {
  const list = db.settings()[key] || [];
  const used = v => db.where('obligations', o => o[obField] === v).length;
  return html`<div class="card"><div class="card-head"><h2>${title}</h2></div><div class="card-body">
    <p class="muted small">${hint}</p>
    <div class="chips mb16">${list.map((v, i) => html`<span class="chip"><button type="button" data-act="rename" data-key="${key}" data-i="${i}" title="Rename">${v}</button>
      <small class="muted">${used(v)}</small><button type="button" data-act="rm-item" data-key="${key}" data-i="${i}" title="Remove">${icon('x')}</button></span>`)}</div>
    <form class="row" data-add="${key}"><input name="v" required placeholder="Add ${title.toLowerCase().replace(/s$/, '')}" style="max-width:280px"><button class="btn ghost sm">${icon('plus')} Add</button></form>
  </div></div>`;
}

function mastersTab() {
  const s = db.settings();
  return html`<div class="grid g2">
    ${listCard('regulators', 'Regulators / authorities', 'regulator', 'Click a name to rename it (obligations using it are updated). The number shows how many obligations use it.')}
    ${listCard('categories', 'Categories', 'category', 'Click a name to rename it. The number shows how many obligations use it.')}
  </div>
  <div class="card mt16"><div class="card-head"><h2>Importance levels</h2><button class="btn ghost sm" data-act="add-imp">${icon('plus')} Add level</button></div>
    <div class="card-body flush table-wrap"><table class="table responsive">
      <thead><tr><th>Level</th><th>Key</th><th>Reminders (days before due)</th><th>Escalation ladder</th><th>Snooze</th><th></th></tr></thead>
      <tbody>${s.importance.map((l, i) => html`<tr>
        <td><span class="imp" style="--c:${l.color}"><span class="dot"></span>${l.label}</span></td>
        <td><code>${l.key}</code></td>
        <td>${(l.reminders || []).map(d => (d === 0 ? 'due day' : `T–${d}`)).join(', ') || '—'}</td>
        <td class="small">${ladderText(l.escalations)}</td>
        <td>${l.allowSnooze === false ? html`<span class="badge tone-red">Not allowed</span>` : html`<span class="badge tone-grey">Allowed</span>`}</td>
        <td class="nowrap right"><button class="btn ghost sm" data-act="edit-imp" data-i="${i}">${icon('pencil-simple')} Edit</button>
          <button class="icon-btn sm" data-act="rm-imp" data-i="${i}" title="Remove">${icon('trash')}</button></td></tr>`)}</tbody></table></div>
    <div class="card-body"><p class="muted small">Importance drives the reminder and escalation ladder unless an obligation or task overrides it. Snooze is never allowed on Critical items by default.</p></div></div>
  <div class="card mt16"><div class="card-head"><h2>Custom fields library</h2><button class="btn ghost sm" data-act="add-cf">${icon('plus')} Add field</button></div>
    <div class="card-body flush table-wrap"><table class="table">
      <thead><tr><th>Label</th><th>Key</th><th>Type</th><th>Used by templates</th><th></th></tr></thead>
      <tbody>${s.customFields.map((f, i) => html`<tr><td><b>${f.label}</b></td><td><code>${f.key}</code></td><td>${f.type}</td>
        <td>${cfUsage(f.key)}</td>
        <td class="right nowrap"><button class="btn ghost sm" data-act="edit-cf" data-i="${i}">${icon('pencil-simple')}</button>
        <button class="icon-btn sm" data-act="rm-cf" data-i="${i}" title="Remove">${icon('trash')}</button></td></tr>`)}</tbody></table></div>
    <div class="card-body"><p class="muted small">Fields captured on tasks as filing proof (SRN, ARN, amount paid…). Template tasks pick which fields are required before closing.</p></div></div>`;
}
function cfUsage(key) {
  return db.all('templates').filter(t => (t.stages || []).some(s => s.tasks.some(x => (x.requiredFields || []).includes(key)))).length;
}

function impModal(i) {
  const s = db.settings();
  const isNew = i == null;
  const l = isNew ? { key: '', label: '', color: '#00B0FF', reminders: s.defaultReminders, escalations: s.defaultEscalations, allowSnooze: true } : s.importance[i];
  openModal({
    title: isNew ? 'Add importance level' : `Edit ${l.label}`, wide: true,
    body: html`<form class="form">
      <div class="fld-row">
        <label class="fld"><span>Label<em>*</em></span><input name="label" required value="${l.label}"></label>
        <label class="fld"><span>Key</span><input name="key" ${isNew ? raw('required pattern="[a-z][a-z0-9_-]*"') : raw('readonly')} value="${l.key}"><small class="help">${isNew ? 'Lower-case, no spaces. Cannot be changed later.' : 'Stored on obligations – cannot be changed.'}</small></label>
        <label class="fld"><span>Colour</span><input type="color" name="color" value="${l.color}"></label>
      </div>
      <label class="fld"><span>Reminder ladder (days before due)</span><input name="reminders" value="${(l.reminders || []).join(', ')}"><small class="help">Comma separated. 0 = on the due day. E.g. 15, 7, 3, 1, 0</small></label>
      <fieldset><legend>Overdue escalation ladder</legend>${escEditor(l.escalations)}</fieldset>
      <label class="check"><input type="checkbox" name="allowSnooze" ${chk(l.allowSnooze !== false)}> Allow owners to snooze reminders</label>
      ${l.key === 'critical' ? html`<small class="help">Recommended: keep snooze off for Critical.</small>` : ''}
    </form>`,
    onMount: root => bindEsc(root),
    actions: [{ label: 'Cancel' }, {
      label: 'Save', kind: 'primary', onClick: async (close, root) => {
        const form = $('form', root);
        if (!form.reportValidity()) return false;
        const v = readForm(form);
        if (isNew && s.importance.some(x => x.key === v.key)) throw new Error('That key already exists');
        const lvl = { ...l, key: isNew ? v.key : l.key, label: v.label, color: v.color, reminders: parseDays(v.reminders), escalations: readEsc(root), allowSnooze: !!v.allowSnooze };
        const importance = isNew ? [...s.importance, lvl] : s.importance.map((x, j) => (j === i ? lvl : x));
        await saveSettings({ importance }, `${isNew ? 'Added' : 'Updated'} importance level ${lvl.label}`);
      },
    }],
  });
}

function cfModal(i) {
  const s = db.settings();
  const isNew = i == null;
  const f = isNew ? { key: '', label: '', type: 'text' } : s.customFields[i];
  formDialog(isNew ? 'Add custom field' : `Edit ${f.label}`, [
    { name: 'label', label: 'Label', required: true, value: f.label },
    isNew ? { name: 'key', label: 'Key', required: true, value: '', help: 'Letters and numbers, no spaces, e.g. udinNo. Cannot be changed later.' } : null,
    { name: 'type', label: 'Type', type: 'select', options: options([{ value: 'text', label: 'Text' }, { value: 'date', label: 'Date' }, { value: 'number', label: 'Number' }], f.type) },
  ].filter(Boolean)).then(async v => {
    if (!v) return;
    try {
      if (isNew) {
        if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(v.key)) throw new Error('Key must start with a letter and contain only letters, numbers or _');
        if (s.customFields.some(x => x.key === v.key)) throw new Error('That key already exists');
      }
      const nf = { key: isNew ? v.key : f.key, label: v.label, type: v.type };
      const customFields = isNew ? [...s.customFields, nf] : s.customFields.map((x, j) => (j === i ? nf : x));
      await saveSettings({ customFields }, `${isNew ? 'Added' : 'Updated'} custom field ${nf.label}`);
    } catch (err) { errorToast(err); }
  });
}

function bindMasters(page) {
  const obField = { regulators: 'regulator', categories: 'category' };
  on(page, 'submit', 'form[data-add]', async (e, f) => {
    e.preventDefault();
    const key = f.dataset.add;
    const v = new FormData(f).get('v').trim();
    const list = db.settings()[key] || [];
    if (!v) return;
    if (list.some(x => x.toLowerCase() === v.toLowerCase())) return errorToast(new Error('Already in the list'));
    try { await saveSettings({ [key]: [...list, v] }, `Added "${v}" to ${key}`); } catch (err) { errorToast(err); }
  });
  on(page, 'click', '[data-act=rm-item]', async (e, b) => {
    const key = b.dataset.key, i = Number(b.dataset.i);
    const list = db.settings()[key];
    const v = list[i];
    const n = db.where('obligations', o => o[obField[key]] === v).length;
    if (!await confirmDialog('Remove from list', n ? `"${v}" is used by ${n} obligation(s). They will keep the value, but it won't be selectable for new ones. Remove anyway?` : `Remove "${v}"?`, { okLabel: 'Remove', danger: n > 0 })) return;
    try { await saveSettings({ [key]: list.filter((_, j) => j !== i) }, `Removed "${v}" from ${key}`); } catch (err) { errorToast(err); }
  });
  on(page, 'click', '[data-act=rename]', async (e, b) => {
    const key = b.dataset.key, i = Number(b.dataset.i);
    const list = db.settings()[key];
    const old = list[i];
    const v = await formDialog('Rename', [{ name: 'v', label: 'Name', required: true, value: old }]);
    if (!v || v.v === old) return;
    try {
      if (list.some((x, j) => j !== i && x.toLowerCase() === v.v.toLowerCase())) throw new Error('Already in the list');
      const obs = db.where('obligations', o => o[obField[key]] === old);
      await db.batch(obs.map(o => ({ col: 'obligations', doc: { ...o, [obField[key]]: v.v } })));
      await saveSettings({ [key]: list.map((x, j) => (j === i ? v.v : x)) }, `Renamed "${old}" to "${v.v}" in ${key} (${obs.length} obligation(s) updated)`);
    } catch (err) { errorToast(err); }
  });
  on(page, 'click', '[data-act=add-imp]', () => impModal(null));
  on(page, 'click', '[data-act=edit-imp]', (e, b) => impModal(Number(b.dataset.i)));
  on(page, 'click', '[data-act=rm-imp]', async (e, b) => {
    const s = db.settings(); const i = Number(b.dataset.i); const l = s.importance[i];
    const n = db.where('obligations', o => o.importance === l.key).length + db.where('tasks', t => t.importance === l.key && !['done', 'na'].includes(t.status)).length;
    if (n) return errorToast(new Error(`"${l.label}" is used by ${n} obligation(s)/open task(s). Change those first.`));
    if (s.importance.length <= 1) return errorToast(new Error('At least one level is needed'));
    if (!await confirmDialog('Remove level', `Remove importance level "${l.label}"?`, { okLabel: 'Remove', danger: true })) return;
    try { await saveSettings({ importance: s.importance.filter((_, j) => j !== i) }, `Removed importance level ${l.label}`); } catch (err) { errorToast(err); }
  });
  on(page, 'click', '[data-act=add-cf]', () => cfModal(null));
  on(page, 'click', '[data-act=edit-cf]', (e, b) => cfModal(Number(b.dataset.i)));
  on(page, 'click', '[data-act=rm-cf]', async (e, b) => {
    const s = db.settings(); const i = Number(b.dataset.i); const f = s.customFields[i];
    const n = cfUsage(f.key);
    if (!await confirmDialog('Remove field', n ? `"${f.label}" is required by ${n} template(s). Existing values stay on tasks, but the field will no longer be offered. Remove anyway?` : `Remove "${f.label}"?`, { okLabel: 'Remove', danger: true })) return;
    try { await saveSettings({ customFields: s.customFields.filter((_, j) => j !== i) }, `Removed custom field ${f.label}`); } catch (err) { errorToast(err); }
  });
}

// ================================================================== CALENDAR
function calendarTab() {
  const s = db.settings();
  const hol = [...(s.holidays || [])].sort((a, b) => a.date.localeCompare(b.date));
  const years = [...new Set([...hol.map(h => Number(h.date.slice(0, 4))), Number(todayIST().slice(0, 4))])].sort();
  if (!state.calYear || !years.includes(state.calYear)) state.calYear = Number(todayIST().slice(0, 4));
  const list = hol.filter(h => h.date.startsWith(String(state.calYear)));
  return html`<div class="grid g-2-1">
    <div class="card"><div class="card-head"><h2>Holiday calendar</h2>
      <div class="row">
        <select data-act="year" style="width:auto">${options(years.map(y => ({ value: y, label: String(y) })), state.calYear)}</select>
        <button class="btn ghost sm" data-act="hol-template">${icon('download-simple')} Template</button>
        <button class="btn ghost sm" data-act="hol-export">${icon('file-xls')} Export</button>
        <label class="btn primary sm">${icon('upload-simple')} Upload Excel<input type="file" accept=".xlsx,.xls,.csv" data-act="hol-upload" hidden></label>
      </div></div>
      <div class="card-body"><div class="alert alert-warn">${icon('warning')}<div>Seeded with fixed-date national holidays only – upload the full national + Maharashtra list each year.</div></div></div>
      <div class="card-body flush table-wrap"><table class="table">
        <thead><tr><th>Date</th><th>Day</th><th>Holiday</th><th></th></tr></thead>
        <tbody>${list.length ? list.map(h => html`<tr><td class="nowrap">${fmt(h.date)}</td><td>${DOW[dow(h.date)]}</td><td>${h.name}</td>
          <td class="right"><button class="icon-btn sm" data-act="rm-hol" data-date="${h.date}" title="Remove">${icon('trash')}</button></td></tr>`)
          : html`<tr><td colspan="4" class="muted">No holidays for ${state.calYear}.</td></tr>`}</tbody></table></div>
      <div class="card-body"><form class="row" data-act="add-hol">
        <input type="date" name="date" required style="max-width:170px"><input name="name" required placeholder="Holiday name" style="max-width:260px">
        <button class="btn ghost sm">${icon('plus')} Add holiday</button></form></div>
    </div>
    <div class="card"><div class="card-head"><h2>Working week & financial year</h2></div><div class="card-body">
      <form class="form" data-act="cal-settings">
        <fieldset><legend>Weekend (non-working) days</legend><div class="chips">${DOW.map((d, i) => html`<label class="check"><input type="checkbox" name="weekend" value="${i}" ${chk((s.weekendDays || []).includes(i))}> ${d}</label>`)}</div></fieldset>
        <label class="fld"><span>Financial year starts in</span><select name="fyStartMonth">${options(MONTHS.map((m, i) => ({ value: i + 1, label: m })), s.fyStartMonth || 4)}</select>
          <small class="help">April for Indian FY (April–March). Obligations can still use calendar year individually.</small></label>
        <p class="muted small">When a due date lands on a weekend or holiday it moves earlier or later, as set on each obligation. Task deadlines always move to the previous working day.</p>
        <div><button class="btn primary">Save</button></div>
      </form></div></div>
  </div>`;
}

function normDate(v) {
  if (v instanceof Date && !isNaN(v)) return ymd(v.getFullYear(), v.getMonth() + 1, v.getDate());
  const s = String(v || '').trim();
  let m;
  if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/))) return ymd(+m[1], +m[2], +m[3]);
  if ((m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/))) return ymd(+m[3], +m[2], +m[1]); // DD-MM-YYYY
  if ((m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2})$/))) return ymd(2000 + +m[3], +m[1], +m[2]); // SheetJS m/d/yy
  const t = Date.parse(s);
  if (!isNaN(t)) { const d = new Date(t); return ymd(d.getFullYear(), d.getMonth() + 1, d.getDate()); }
  return null;
}

function bindCalendar(page) {
  on(page, 'change', '[data-act=year]', (e, s) => { state.calYear = Number(s.value); location.hash = '#/admin/calendar'; render(page.parentElement, ['calendar']); });
  on(page, 'submit', 'form[data-act=add-hol]', async (e, f) => {
    e.preventDefault();
    const v = readForm(f);
    const hol = db.settings().holidays || [];
    if (hol.some(h => h.date === v.date)) return errorToast(new Error(`${fmt(v.date)} is already a holiday`));
    state.calYear = Number(v.date.slice(0, 4));
    try { await saveSettings({ holidays: [...hol, { date: v.date, name: v.name }].sort((a, b) => a.date.localeCompare(b.date)) }, `Added holiday ${v.name} on ${fmt(v.date)}`); } catch (err) { errorToast(err); }
  });
  on(page, 'click', '[data-act=rm-hol]', async (e, b) => {
    const hol = db.settings().holidays || [];
    const h = hol.find(x => x.date === b.dataset.date);
    if (!await confirmDialog('Remove holiday', `Remove ${h.name} (${fmt(h.date)})?`, { okLabel: 'Remove' })) return;
    try { await saveSettings({ holidays: hol.filter(x => x.date !== h.date) }, `Removed holiday ${h.name} on ${fmt(h.date)}`); } catch (err) { errorToast(err); }
  });
  on(page, 'click', '[data-act=hol-template]', () => {
    try { exportExcel('holiday-calendar-template', [{ Date: '2027-01-26', Name: 'Republic Day' }, { Date: '2027-05-01', Name: 'Maharashtra Day' }]); } catch (err) { errorToast(err); }
  });
  on(page, 'click', '[data-act=hol-export]', () => {
    try { exportExcel('holiday-calendar', (db.settings().holidays || []).map(h => ({ Date: h.date, Day: DOW[dow(h.date)], Name: h.name }))); } catch (err) { errorToast(err); }
  });
  on(page, 'change', '[data-act=hol-upload]', async (e, input) => {
    const file = input.files[0]; if (!file) return;
    try {
      const rows = await readExcel(file);
      const pick = (r, k) => { const key = Object.keys(r).find(x => x.trim().toLowerCase() === k); return key ? r[key] : ''; };
      const map = new Map((db.settings().holidays || []).map(h => [h.date, h]));
      let added = 0, updated = 0, skipped = 0;
      for (const r of rows) {
        const d = normDate(pick(r, 'date'));
        const name = String(pick(r, 'name') || pick(r, 'holiday') || '').trim();
        if (!d || !isValidDate(d) || !name) { skipped++; continue; }
        if (map.has(d)) { if (map.get(d).name !== name) updated++; } else added++;
        map.set(d, { date: d, name });
      }
      if (!added && !updated) { toast(`Nothing new in the file${skipped ? ` (${skipped} row(s) skipped)` : ''}`); return; }
      await saveSettings({ holidays: [...map.values()].sort((a, b) => a.date.localeCompare(b.date)) }, `Holiday upload "${file.name}": ${added} added, ${updated} renamed`);
      toast(`${added} added, ${updated} updated${skipped ? `, ${skipped} row(s) skipped (need Date + Name)` : ''}`);
    } catch (err) { errorToast(err); } finally { input.value = ''; }
  });
  on(page, 'submit', 'form[data-act=cal-settings]', async (e, f) => {
    e.preventDefault();
    const fd = new FormData(f);
    const weekendDays = fd.getAll('weekend').map(Number).sort();
    if (weekendDays.length > 5) return errorToast(new Error('At least two working days are needed'));
    try { await saveSettings({ weekendDays, fyStartMonth: Number(fd.get('fyStartMonth')) }, `Weekend days: ${weekendDays.map(i => DOW[i]).join(', ') || 'none'}; FY starts ${MONTHS[Number(fd.get('fyStartMonth')) - 1]}`); } catch (err) { errorToast(err); }
  });
}

// ================================================================== REMINDERS
function remindersTab() {
  const s = db.settings();
  return html`<div class="alert alert-info mb16">${icon('stack')}<div>Reminder rules apply at three levels: <b>global default → obligation → individual task</b>.
    The most specific one wins. Importance levels (Master lists) set the ladder for each level of importance; these global defaults are the fallback.</div></div>
  <form class="card" data-act="rem-form"><div class="card-head"><h2>Reminders & escalations</h2><button class="btn primary sm">Save</button></div>
    <div class="card-body form">
      <label class="fld"><span>Default reminder ladder (days before due)</span><input name="defaultReminders" value="${(s.defaultReminders || []).join(', ')}">
        <small class="help">Sent to the task owner. 0 = on the due day. E.g. 15, 7, 3, 1, 0</small></label>
      <fieldset><legend>Default overdue escalation ladder</legend>${escEditor(s.defaultEscalations)}
        <small class="help">“Escalation heads” are set on the Users tab (e.g. CFO / Principal Officer).</small></fieldset>
      <div class="fld-row">
        <label class="fld"><span>Create cycles this many days before the first task</span><input type="number" min="1" max="365" name="generateAheadDays" value="${s.generateAheadDays}"></label>
        <label class="fld"><span>App URL used in email links</span><input name="appUrl" type="url" value="${s.appUrl || ''}" placeholder="https://compliancedesk.web.app"></label>
      </div>
      <fieldset><legend>Summaries</legend><div class="stack">
        <label class="check"><input type="checkbox" name="digest" ${chk(s.digest?.enabled !== false)}> Daily digest email to each user (overdue, due today, due this week)</label>
        <div class="row"><label class="check"><input type="checkbox" name="weekly" ${chk(s.weekly?.enabled !== false)}> Weekly summary to Team Leads, Management and escalation heads on</label>
          <select name="weekday" style="width:auto">${options(DOW.map((d, i) => ({ value: i, label: d })), s.weekly?.weekday ?? 1)}</select></div>
      </div></fieldset>
      <fieldset><legend>Channels</legend><div class="chips">
        <label class="check"><input type="checkbox" name="inapp" ${chk(s.channels?.inapp !== false)}> In-app (bell)</label>
        <label class="check"><input type="checkbox" name="email" ${chk(s.channels?.email !== false)}> Email</label>
        <label class="check"><input type="checkbox" name="push" ${chk(s.channels?.push !== false)}> Push (browser / phone)</label>
        <label class="check muted"><input type="checkbox" disabled> WhatsApp <span class="tag">Phase 2</span></label>
      </div></fieldset>
      <div class="alert alert-warn">${icon('calculator')}<div><b>Compliance score</b> = cycles filed on or before the statutory due date ÷ cycles due in the period (pending past-due cycles count as not on time).
        The formula is still to be agreed with the compliance team.</div></div>
    </div></form>`;
}
function bindReminders(page) {
  on(page, 'submit', 'form[data-act=rem-form]', async (e, f) => {
    e.preventDefault();
    const v = readForm(f);
    const changes = {
      defaultReminders: parseDays(v.defaultReminders),
      defaultEscalations: readEsc(f),
      generateAheadDays: Math.max(1, Number(v.generateAheadDays) || 60),
      appUrl: String(v.appUrl || '').replace(/\/+$/, ''),
      digest: { ...(db.settings().digest || {}), enabled: !!v.digest },
      weekly: { enabled: !!v.weekly, weekday: Number(v.weekday) },
      channels: { ...db.settings().channels, inapp: !!v.inapp, email: !!v.email, push: !!v.push, whatsapp: false },
    };
    try { await saveSettings(changes, 'Updated reminder, escalation and notification settings'); } catch (err) { errorToast(err); }
  });
}

// ================================================================== TEMPLATES
const SAMPLE = {
  name: 'Rahul Deshmukh', task: 'File AOC-4, capture SRN', obligation: 'ROC Annual Filing – AGM, AOC-4 & MGT-7', period: 'FY25-26',
  due_date: '30 Oct 2026', rel: 'Due in 3 days', penalty: 'Additional fee per day of delay', owner: 'Rahul Deshmukh', reviewer: 'Neha Kulkarni',
  regulator: 'MCA/ROC', days_overdue: 4, link: 'https://compliancedesk.web.app/#/task/…', reason: 'SRN missing from the challan upload',
  date: '28 Nov 2026', overdue_count: 1, today_count: 2, week_count: 4, open_count: 18, score: '92% (23/25)',
  list: '• GSTR-3B – Oct 2026 – 20 Nov 2026 (8 days overdue)\n• PF contribution & ECR – 15 Dec 2026 (Due in 17 days)',
};
const VARS_TASK = ['name', 'task', 'obligation', 'period', 'due_date', 'rel', 'penalty', 'owner', 'reviewer', 'regulator', 'days_overdue', 'link', 'reason'];
const VARS_SUM = ['name', 'date', 'overdue_count', 'today_count', 'week_count', 'open_count', 'score', 'list', 'link'];

function templatesTab() {
  const s = db.settings();
  const keys = Object.keys(DEFAULT_SETTINGS.emailTemplates);
  if (!keys.includes(state.tplKey)) state.tplKey = keys[0];
  const k = state.tplKey;
  const t = s.emailTemplates[k] || DEFAULT_SETTINGS.emailTemplates[k];
  const vars = ['digest', 'weekly'].includes(k) ? VARS_SUM : VARS_TASK;
  return html`<div class="tabs sub-tabs">${keys.map(x => html`<button class="tab ${x === k ? 'active' : ''}" data-act="tpl-key" data-k="${x}">${TPL_LABELS[x] || x}</button>`)}</div>
  <div class="grid g2">
    <form class="card" data-act="tpl-form"><div class="card-head"><h2>${TPL_LABELS[k] || k}</h2>
      <div class="row"><button type="button" class="btn ghost sm" data-act="tpl-reset">${icon('arrow-counter-clockwise')} Reset to default</button><button class="btn primary sm">Save</button></div></div>
      <div class="card-body form">
        <label class="fld"><span>Subject</span><input name="subject" value="${t.subject}" data-preview></label>
        <label class="fld"><span>Body</span><textarea name="body" rows="12" data-preview>${t.body}</textarea></label>
        <div><div class="small muted mb8">Variables (click to insert):</div><div class="chips">${vars.map(v => html`<button type="button" class="chip" data-act="ins-var" data-v="${v}"><code>{{${v}}}</code></button>`)}</div></div>
      </div></form>
    <div class="card"><div class="card-head"><h2>Preview</h2><span class="muted small">Sample data</span></div>
      <div class="card-body"><div class="mail-preview"><div class="mail-subj" data-prev-subj>${renderTemplate(t.subject, SAMPLE)}</div><pre class="mail-body" data-prev-body>${renderTemplate(t.body, SAMPLE)}</pre></div></div></div>
  </div>`;
}
function bindTemplates(page) {
  const form = $('form[data-act=tpl-form]', page);
  let lastFocus = $('textarea', form);
  const refresh = () => {
    $('[data-prev-subj]', page).textContent = renderTemplate(form.elements.subject.value, SAMPLE);
    $('[data-prev-body]', page).textContent = renderTemplate(form.elements.body.value, SAMPLE);
  };
  on(page, 'input', '[data-preview]', refresh);
  on(page, 'focusin', '[data-preview]', (e, x) => { lastFocus = x; });
  on(page, 'click', '[data-act=ins-var]', (e, b) => {
    const x = lastFocus; const ins = `{{${b.dataset.v}}}`;
    const p = x.selectionStart ?? x.value.length;
    x.value = x.value.slice(0, p) + ins + x.value.slice(x.selectionEnd ?? p);
    x.focus(); x.selectionStart = x.selectionEnd = p + ins.length; refresh();
  });
  on(page, 'click', '[data-act=tpl-key]', (e, b) => { state.tplKey = b.dataset.k; render(page.parentElement, ['templates']); });
  on(page, 'click', '[data-act=tpl-reset]', () => {
    const d = DEFAULT_SETTINGS.emailTemplates[state.tplKey];
    form.elements.subject.value = d.subject; form.elements.body.value = d.body; refresh();
    toast('Default restored – click Save to keep it');
  });
  on(page, 'submit', 'form[data-act=tpl-form]', async e => {
    e.preventDefault();
    const s = db.settings();
    const k = state.tplKey;
    try { await saveSettings({ emailTemplates: { ...s.emailTemplates, [k]: { subject: form.elements.subject.value, body: form.elements.body.value } } }, `Updated "${TPL_LABELS[k] || k}" notification template`); } catch (err) { errorToast(err); }
  });
}

// ================================================================== SCHEDULER
function schedulerTab() {
  const demo = CONFIG.mode === 'demo';
  const logs = db.where('reminderLog', l => !l.marker).sort((a, b) => (b.at || '').localeCompare(a.at || ''));
  const outbox = db.all('outbox').sort((a, b) => (b.at || '').localeCompare(a.at || ''));
  const r = state.lastRun;
  const taskCell = id => { const t = id && db.get('tasks', id); return t ? html`<a href="#/task/${encodeURIComponent(t.id)}">${t.name}</a>` : html`<span class="muted">—</span>`; };
  return html`<div class="card"><div class="card-head"><h2>Scheduler</h2></div><div class="card-body stack">
    <p>${demo
      ? 'In demo mode nothing runs on a server, so use these buttons to run the daily job yourself. Emails are recorded in the outbox below, not sent.'
      : 'In production, Cloud Functions run the daily job at 08:00 IST: create upcoming cycles, send reminders and escalations, and send the daily digest (weekly summary on the chosen weekday). Emails go out via Resend.'}</p>
    <div class="row">
      <button class="btn ghost" data-act="gen">${icon('plus-circle')} Generate cycles now</button>
      <button class="btn primary" data-act="run">${icon('play')} ${demo ? "Run today's scheduler now" : 'Run catch-up in browser'}</button>
    </div>
    ${demo ? html`<form class="row" data-act="sim"><label class="fld" style="max-width:200px"><span>Simulate a date</span><input type="date" name="date" required min="${todayIST()}" value="${state.simDate}"></label>
      <button class="btn ghost" style="align-self:flex-end">${icon('fast-forward')} Run for that date</button>
      <small class="help" style="align-self:flex-end">See which reminders and escalations would go out on a future day. The results are written to the log like a real run.</small></form>` : ''}
    ${r ? html`<div class="alert alert-ok">${icon('check-circle')}<div><b>Last run (${fmt(r.date)}):</b> ${r.inst} new cycle(s), ${r.tasks} task(s), ${r.notifs} in-app notification(s), ${r.emails} email(s)
      ${r.kinds ? html`<br><span class="small">${r.kinds}</span>` : ''}</div></div>` : ''}
  </div></div>

  <div class="card mt16"><div class="card-head"><h2>Reminder log</h2><span class="muted small">${logs.length} entries${logs.length > state.logLimit ? ` · showing latest ${state.logLimit}` : ''}</span></div>
    <div class="card-body flush table-wrap"><table class="table responsive">
      <thead><tr><th>When</th><th>Recipient</th><th>Channel</th><th>Type</th><th>Task</th></tr></thead>
      <tbody>${logs.length ? logs.slice(0, state.logLimit).map(l => html`<tr><td class="nowrap">${fmtDateTime(l.at)}</td><td>${userName(l.userId)}</td>
        <td><span class="tag">${l.channel || '—'}</span></td><td>${l.kind}</td><td>${taskCell(l.taskId)}</td></tr>`)
        : html`<tr><td colspan="5" class="muted">No reminders sent yet.</td></tr>`}</tbody></table></div></div>

  <div class="card mt16"><div class="card-head"><h2>Email outbox</h2><span class="muted small">${outbox.length} emails${outbox.length > state.logLimit ? ` · showing latest ${state.logLimit}` : ''}</span></div>
    <div class="card-body flush table-wrap"><table class="table responsive">
      <thead><tr><th>When</th><th>To</th><th>Subject</th><th>Type</th><th>Status</th></tr></thead>
      <tbody>${outbox.length ? outbox.slice(0, state.logLimit).map(o => html`<tr class="click" data-act="mail" data-id="${o.id}"><td class="nowrap">${fmtDateTime(o.at)}</td>
        <td>${o.toUserId ? userName(o.toUserId) : ''}<span class="sub">${o.to}</span></td><td>${o.subject}</td><td>${o.kind}</td>
        <td><span class="badge ${o.status === 'sent' ? 'tone-green' : o.status === 'failed' ? 'tone-red' : o.status === 'simulated' ? 'tone-grey' : 'tone-amber'}">${o.status || 'queued'}</span></td></tr>`)
        : html`<tr><td colspan="5" class="muted">No emails yet.</td></tr>`}</tbody></table></div>
    ${Math.max(logs.length, outbox.length) > state.logLimit ? html`<div class="card-body"><button class="btn ghost sm" data-act="more">Show 200 more</button></div>` : ''}</div>`;
}
function summarise(res, date) {
  const count = {};
  res.logs.filter(l => !l.marker && l.channel).forEach(l => { count[l.kind] = (count[l.kind] || 0) + 1; });
  state.lastRun = { date, inst: res.newInstances.length, tasks: res.newTasks.length, notifs: res.notifications.length, emails: res.emails.length, kinds: Object.entries(count).map(([k, n]) => `${k}: ${n}`).join(' · ') };
}
function bindScheduler(page) {
  on(page, 'click', '[data-act=gen]', async (e, b) => {
    b.disabled = true;
    try { const n = await generateNow(); toast(n ? `${n} new cycle(s) created` : 'Nothing new to generate – all upcoming cycles already exist'); } catch (err) { errorToast(err); } finally { b.disabled = false; }
  });
  on(page, 'click', '[data-act=run]', async (e, b) => {
    if (CONFIG.mode !== 'demo' && !await confirmDialog('Run catch-up in browser', 'The Cloud Function normally does this every morning. Running it here creates cycles and queues reminders/escalations that have not been sent yet (already-sent ones are skipped). Continue?', { okLabel: 'Run now' })) return;
    b.disabled = true;
    try { const today = todayIST(); const res = await runSchedulerNow(today); summarise(res, today); toast('Scheduler run complete'); render(page.parentElement, ['scheduler']); }
    catch (err) { errorToast(err); } finally { b.disabled = false; }
  });
  on(page, 'submit', 'form[data-act=sim]', async (e, f) => {
    e.preventDefault();
    const date = new FormData(f).get('date');
    if (!isValidDate(date)) return;
    state.simDate = date;
    try { const res = await runSchedulerNow(date); summarise(res, date); toast(`Simulated ${fmt(date)}`); render(page.parentElement, ['scheduler']); } catch (err) { errorToast(err); }
  });
  on(page, 'click', '[data-act=more]', () => { state.logLimit += 200; render(page.parentElement, ['scheduler']); });
  on(page, 'click', '[data-act=mail]', (e, tr) => {
    const o = db.get('outbox', tr.dataset.id); if (!o) return;
    openModal({
      title: o.subject, wide: true,
      body: html`<p class="small muted">To ${o.to} · ${fmtDateTime(o.at)} · ${o.status || 'queued'}${o.error ? ` · ${o.error}` : ''}</p><pre class="mail-body">${o.text}</pre>
        ${o.taskId && db.get('tasks', o.taskId) ? html`<p><a href="#/task/${encodeURIComponent(o.taskId)}">Open task</a></p>` : ''}`,
    });
  });
}

// ================================================================== DATA
function dataTab() {
  const demo = CONFIG.mode === 'demo';
  return html`<div class="grid g2">
    <div class="card"><div class="card-head"><h2>Records</h2></div><div class="card-body flush"><table class="table">
      <thead><tr><th>Collection</th><th class="right">Records${demo ? '' : ' (loaded)'}</th></tr></thead>
      <tbody>${COLLECTIONS.map(c => html`<tr><td><code>${c}</code></td><td class="right">${db.all(c).length}</td></tr>`)}</tbody></table></div></div>
    <div class="card"><div class="card-head"><h2>${demo ? 'Demo data' : 'Backups'}</h2></div><div class="card-body stack">
      ${demo ? html`<p>Demo data lives only in this browser (localStorage and IndexedDB). Resetting deletes every change and recreates the sample obligations, templates, cycles and users.</p>
        <div><button class="btn danger" data-act="reset">${icon('arrow-counter-clockwise')} Reset demo data</button></div>`
      : html`<p>Data is stored in Cloud Firestore and files in Firebase Storage. Set up scheduled Firestore exports to Cloud Storage for backups (see README).</p>
        <p class="muted small">Documents and the audit trail are never hard-deleted from the app.</p>`}
    </div></div></div>`;
}
function bindData(page) {
  on(page, 'click', '[data-act=reset]', async () => {
    if (!await confirmDialog('Reset demo data', 'This deletes all demo changes in this browser and reloads the sample data. Continue?', { okLabel: 'Reset', danger: true })) return;
    try { await resetDemo(); toast('Demo data reset'); location.reload(); } catch (err) { errorToast(err); }
  });
}

