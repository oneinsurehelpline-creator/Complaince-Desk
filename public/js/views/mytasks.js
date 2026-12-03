// My Tasks: Overdue / Due today / This week / Upcoming / Waiting for my review / Waiting on others / Done
import { db } from '../data.js';
import { html, mount, on, icon, me, has, statusBadge, importancePill, dueLabel, personChip, empty, userOptions, options } from '../ui.js';
import { todayIST, addDays } from '../shared/dates.js';
import { isClosed } from '../shared/defaults.js';
import { exportExcel, xDate } from '../excel.js';

const state = { tab: null, scope: 'mine', owner: '', regulator: '', q: '' };

function buckets(tasks, uid, today) {
  const week = addDays(today, 7);
  const active = t => !isClosed(t) && !['submitted', 'na_pending'].includes(t.status);
  const mine = state.scope === 'team' ? tasks.filter(t => !state.owner || t.ownerId === state.owner) : tasks.filter(t => t.ownerId === uid);
  const reviewQ = tasks.filter(t => (t.status === 'submitted' && (t.reviewerId === uid || (state.scope === 'team' && has('lead', 'admin')))) || (t.status === 'na_pending' && has('lead', 'admin')));
  return {
    overdue: mine.filter(t => active(t) && t.dueDate < today),
    today: mine.filter(t => active(t) && t.dueDate === today),
    week: mine.filter(t => active(t) && t.dueDate > today && t.dueDate <= week),
    upcoming: mine.filter(t => active(t) && t.dueDate > week),
    review: reviewQ,
    waiting: mine.filter(t => ['submitted', 'na_pending'].includes(t.status)),
    done: mine.filter(t => isClosed(t) && (t.completedAt || '').slice(0, 10) >= addDays(today, -45)),
  };
}

const TABS = [
  ['overdue', 'Overdue', 'warning-circle'], ['today', 'Due today', 'clock'], ['week', 'This week', 'calendar-dots'],
  ['upcoming', 'Upcoming', 'calendar-plus'], ['review', 'Waiting for my review', 'seal-check'], ['waiting', 'Waiting on others', 'hourglass'], ['done', 'Done (45 days)', 'check-circle'],
];

export async function render(el) {
  const uid = me().id, today = todayIST();
  const openInst = new Set(db.where('instances', i => i.status !== 'cancelled').map(i => i.id));
  let tasks = db.where('tasks', t => openInst.has(t.instanceId) && t.dueDate);
  if (state.regulator) tasks = tasks.filter(t => db.get('instances', t.instanceId)?.regulator === state.regulator);
  if (state.q) { const q = state.q.toLowerCase(); tasks = tasks.filter(t => `${t.name} ${db.get('instances', t.instanceId)?.obligationName}`.toLowerCase().includes(q)); }
  const b = buckets(tasks, uid, today);
  if (!state.tab) state.tab = b.overdue.length ? 'overdue' : b.review.length ? 'review' : b.today.length ? 'today' : 'week';
  const list = b[state.tab].sort((x, y) => state.tab === 'done' ? (y.completedAt || '').localeCompare(x.completedAt || '') : x.dueDate.localeCompare(y.dueDate));
  const showOwner = state.scope === 'team' || state.tab === 'review';
  const lead = has('lead', 'admin');

  mount(el, html`<div class="page">
    <div class="page-head">
      <div><div class="eyebrow">Task execution</div><h1>${state.scope === 'team' ? 'Team tasks' : 'My Tasks'}</h1>
        <div class="sub">${b.overdue.length} overdue · ${b.today.length} due today · ${b.week.length} this week${b.review.length ? ` · ${b.review.length} waiting for review` : ''}</div></div>
      <div class="actions">
        ${lead ? html`<div class="row"><button class="btn ${state.scope === 'mine' ? 'primary' : 'ghost'} sm" data-scope="mine">Mine</button><button class="btn ${state.scope === 'team' ? 'primary' : 'ghost'} sm" data-scope="team">Whole team</button></div>` : ''}
        <button class="btn ghost sm" data-act="export">${icon('microsoft-excel-logo')} Export</button>
      </div>
    </div>
    <div class="filters">
      <input type="search" placeholder="Search tasks or obligations" value="${state.q}" data-f="q">
      <select data-f="regulator">${options(db.settings().regulators, state.regulator, { blank: 'All regulators' })}</select>
      ${state.scope === 'team' ? html`<select data-f="owner">${userOptions(state.owner, { blank: 'All owners' })}</select>` : ''}
    </div>
    <div class="tabs" role="tablist">${TABS.map(([k, l, ic]) => html`<button class="tab ${state.tab === k ? 'active' : ''}" data-tab="${k}" role="tab">${icon(ic)} ${l} <span class="n ${k === 'overdue' && b[k].length ? 'hot' : ''}">${b[k].length}</span></button>`)}</div>
    <div class="card">${list.length ? html`<div class="table-wrap"><table class="table responsive">
      <thead><tr><th>Task</th><th>Stage</th><th>Due</th><th>Status</th><th>Importance</th>${showOwner ? html`<th>Owner</th>` : ''}</tr></thead>
      <tbody>${list.map(t => {
        const inst = db.get('instances', t.instanceId);
        const waitingOn = (t.deps || []).map(id => db.get('tasks', id)).filter(d => d && !isClosed(d));
        return html`<tr class="click ${t.dueDate < today && !isClosed(t) ? 'overdue' : ''}" data-href="#/task/${encodeURIComponent(t.id)}">
          <td class="title"><a href="#/task/${encodeURIComponent(t.id)}">${t.name}</a>
            <span class="sub">${inst?.obligationName} · ${inst?.periodLabel}</span>
            ${waitingOn.length ? html`<span class="tag" title="Finish-to-start dependency">${icon('lock-simple')} Waiting on: ${waitingOn.map(d => d.name).join(', ')}</span>` : ''}
            ${t.rejection && t.status === 'in_progress' ? html`<span class="badge tone-red">Sent back</span>` : ''}</td>
          <td class="muted">${t.stageName}</td>
          <td>${dueLabel(t.dueDate, t.status)}</td>
          <td>${statusBadge(t.status)}</td>
          <td>${importancePill(t.importance)}</td>
          ${showOwner ? html`<td>${personChip(state.tab === 'review' && t.status === 'submitted' ? t.ownerId : t.ownerId)}</td>` : ''}
        </tr>`;
      })}</tbody></table></div>` : empty(state.tab === 'overdue' ? 'Nothing overdue. Nice work.' : 'Nothing here.')}</div>
  </div>`);

  const page = el.firstElementChild;
  on(page, 'click', '[data-tab]', (e, b2) => { state.tab = b2.dataset.tab; render(el); });
  on(page, 'click', '[data-scope]', (e, b2) => { state.scope = b2.dataset.scope; state.owner = ''; render(el); });
  on(page, 'click', 'tr[data-href]', (e, tr) => { if (!e.target.closest('a')) location.hash = tr.dataset.href; });
  on(page, 'change', 'select[data-f]', (e, s) => { state[s.dataset.f] = s.value; render(el); });
  let tmr;
  on(page, 'input', 'input[data-f=q]', (e, s) => { clearTimeout(tmr); tmr = setTimeout(() => { state.q = s.value; render(el); const n = el.querySelector('input[data-f=q]'); n?.focus(); n?.setSelectionRange(n.value.length, n.value.length); }, 300); });
  on(page, 'click', '[data-act=export]', () => exportExcel(`tasks-${state.tab}-${todayIST()}`, list.map(t => {
    const inst = db.get('instances', t.instanceId);
    return { Task: t.name, Obligation: inst?.obligationName, Period: inst?.periodLabel, Stage: t.stageName, Due: xDate(t.dueDate), Status: t.status, Importance: t.importance, Owner: db.get('users', t.ownerId)?.name, Reviewer: db.get('users', t.reviewerId)?.name || '' };
  })));
}
