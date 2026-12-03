// Audit trail: immutable log of every action.
import { db } from '../data.js';
import { html, mount, on, icon, options, empty, errorToast } from '../ui.js';
import { fmtDateTime, todayIST } from '../shared/dates.js';
import { exportExcel } from '../excel.js';

const state = { action: '', user: '', entity: '', from: '', to: '', q: '', limit: 100 };

const compact = v => {
  if (v == null || v === '') return '';
  if (typeof v === 'object') return Object.entries(v).map(([k, x]) => `${k}: ${typeof x === 'object' ? JSON.stringify(x) : x}`).join(', ');
  return String(v);
};
const userLabel = (a) => a.userName || db.get('users', a.userId)?.name || a.userId;
const link = a => a.entity === 'task' && db.get('tasks', a.entityId) ? `#/task/${encodeURIComponent(a.entityId)}`
  : a.entity === 'instance' ? `#/instance/${encodeURIComponent(a.entityId)}`
  : a.instanceId ? `#/instance/${encodeURIComponent(a.instanceId)}` : '';

function filtered() {
  const q = state.q.toLowerCase();
  return db.all('audit').filter(a =>
    (!state.action || a.action === state.action) && (!state.user || a.userId === state.user) && (!state.entity || a.entity === state.entity) &&
    (!state.from || (a.at || '') >= state.from) && (!state.to || (a.at || '').slice(0, 10) <= state.to) &&
    (!q || [a.summary, a.reason, a.userName, compact(a.before), compact(a.after)].join(' ').toLowerCase().includes(q)))
    .sort((a, b) => (b.at || '').localeCompare(a.at || ''));
}

export async function render(el) {
  const all = db.all('audit');
  const actions = [...new Set(all.map(a => a.action))].sort();
  const entities = [...new Set(all.map(a => a.entity))].sort();
  const users = [...new Map(all.map(a => [a.userId, userLabel(a)])).entries()].sort((a, b) => String(a[1]).localeCompare(String(b[1])));
  const rows = filtered();

  mount(el, html`<div class="page">
    <div class="page-head">
      <div><div class="eyebrow">Records</div><h1>Audit Trail</h1><div class="sub">Every change, who made it and when. Entries cannot be edited or deleted.</div></div>
      <div class="actions"><button class="btn ghost" data-act="export">${icon('file-xls')} Export to Excel</button></div>
    </div>
    <div class="filters">
      <input type="search" data-f="q" placeholder="Search…" value="${state.q}">
      <select data-f="action" aria-label="Action">${options(actions.map(a => ({ value: a, label: a.replace(/_/g, ' ') })), state.action, { blank: 'All actions' })}</select>
      <select data-f="user" aria-label="User">${options(users.map(([v, l]) => ({ value: v, label: l })), state.user, { blank: 'All users' })}</select>
      <select data-f="entity" aria-label="Entity">${options(entities, state.entity, { blank: 'All record types' })}</select>
      <input type="date" data-f="from" value="${state.from}" aria-label="From date" max="${todayIST()}">
      <input type="date" data-f="to" value="${state.to}" aria-label="To date">
      <span class="small muted">${rows.length} entr${rows.length === 1 ? 'y' : 'ies'}</span>
    </div>
    <div class="card"><div class="card-body flush">${rows.length ? html`<div class="table-wrap"><table class="table responsive">
      <thead><tr><th>When</th><th>Who</th><th>Action</th><th>What happened</th><th>Change / reason</th></tr></thead>
      <tbody>${rows.slice(0, state.limit).map(a => {
        const href = link(a);
        const b = compact(a.before), af = compact(a.after);
        return html`<tr>
          <td class="nowrap small">${fmtDateTime(a.at)}</td>
          <td class="nowrap">${userLabel(a)}</td>
          <td><span class="tag">${String(a.action || '').replace(/_/g, ' ')}</span></td>
          <td>${href ? html`<a href="${href}">${a.summary}</a>` : a.summary}</td>
          <td class="small">${b || af ? html`<div><span class="muted">${b || '—'}</span> → <b>${af || '—'}</b></div>` : ''}${a.reason ? html`<div><b>Reason:</b> ${a.reason}</div>` : ''}${a.ref ? html`<div><b>Ref:</b> ${a.ref}</div>` : ''}</td>
        </tr>`;
      })}</tbody></table></div>
      ${rows.length > state.limit ? html`<div class="pad center"><button class="btn ghost" data-act="more">Show more (${rows.length - state.limit} left)</button></div>` : ''}`
      : empty('No audit entries match these filters.', 'clock-counter-clockwise')}</div></div>
  </div>`);

  const page = el.firstElementChild;
  on(page, 'change', 'select[data-f], input[type=date][data-f]', (e, t) => { state[t.dataset.f] = t.value; state.limit = 100; render(el); });
  on(page, 'input', 'input[data-f=q]', (e, t) => {
    state.q = t.value; state.limit = 100; clearTimeout(render._t);
    render._t = setTimeout(async () => { await render(el); const i = el.querySelector('input[data-f=q]'); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }, 250);
  });
  on(page, 'click', '[data-act=more]', () => { state.limit += 100; render(el); });
  on(page, 'click', '[data-act=export]', () => {
    try {
      exportExcel(`Audit_Trail_${todayIST()}`, rows.map(a => ({
        When: fmtDateTime(a.at), Who: userLabel(a), Action: a.action, Record: a.entity, 'Record ID': a.entityId,
        Summary: a.summary, Before: compact(a.before), After: compact(a.after), Reason: a.reason || '', Reference: a.ref || '',
      })));
    } catch (err) { errorToast(err); }
  });
}
