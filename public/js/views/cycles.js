// Compliance Tracker: every running/finished cycle (instance) of every obligation.
import { db } from '../data.js';
import { html, mount, on, icon, has, can, importancePill, dueLabel, personChip, progressBar, empty, options, userOptions, formDialog, toast, errorToast } from '../ui.js';
import { instanceActions, generateNow } from '../services.js';
import { todayIST, fyStartYear, fyLabel, fmt, relDays } from '../shared/dates.js';
import { isClosed, FREQUENCIES } from '../shared/defaults.js';
import { exportExcel, xDate } from '../excel.js';

const state = { tab: 'open', regulator: '', fy: '', importance: '', owner: '', q: '' };

export function cycleInfo(inst, today = todayIST()) {
  const tasks = db.where('tasks', t => t.instanceId === inst.id).sort((a, b) => a.order - b.order);
  const done = tasks.filter(isClosed).length;
  const next = tasks.filter(t => !isClosed(t)).sort((a, b) => (a.dueDate || '').localeCompare(b.dueDate || ''))[0];
  const overdueTasks = tasks.filter(t => !isClosed(t) && t.dueDate < today).length;
  let status;
  if (inst.status === 'cancelled') status = { label: 'Cancelled', tone: 'grey' };
  else if (inst.status === 'completed') status = inst.onTime ? { label: 'Completed on time', tone: 'green' } : { label: 'Completed late', tone: 'amber' };
  else if (inst.dueDate < today) status = { label: 'Overdue', tone: 'red' };
  else if (overdueTasks) status = { label: 'Behind schedule', tone: 'amber' };
  else status = { label: 'On track', tone: 'blue' };
  return { tasks, done, total: tasks.length, next, overdueTasks, status };
}

export async function render(el) {
  const s = db.settings(), today = todayIST();
  const fyOf = i => fyLabel(fyStartYear(i.dueDate, s.fyStartMonth), s.fyStartMonth);
  const all = db.all('instances').filter(i => i.dueDate);
  const fys = [...new Set(all.map(fyOf))].sort().reverse();
  let list = all.filter(i =>
    (!state.regulator || i.regulator === state.regulator) && (!state.fy || fyOf(i) === state.fy) &&
    (!state.importance || i.importance === state.importance) &&
    (!state.owner || db.get('obligations', i.obligationId)?.ownerId === state.owner) &&
    (!state.q || `${i.obligationName} ${i.periodLabel}`.toLowerCase().includes(state.q.toLowerCase())));
  const infos = new Map(list.map(i => [i.id, cycleInfo(i, today)]));
  const tabs = {
    open: list.filter(i => i.status === 'open'),
    behind: list.filter(i => i.status === 'open' && (i.dueDate < today || infos.get(i.id).overdueTasks)),
    completed: list.filter(i => i.status === 'completed'),
    all: list,
  };
  const rows = tabs[state.tab].sort((a, b) => (state.tab === 'completed' ? b.dueDate.localeCompare(a.dueDate) : a.dueDate.localeCompare(b.dueDate)));
  const manage = can.manage();

  mount(el, html`<div class="page">
    <div class="page-head">
      <div><div class="eyebrow">All obligations</div><h1>Compliance Tracker</h1>
        <div class="sub">Every cycle of every obligation, its progress and current stage.</div></div>
      <div class="actions">
        ${manage ? html`<button class="btn ghost" data-act="trigger">${icon('lightning')} Start event-based cycle</button>
          <button class="btn ghost" data-act="generate">${icon('arrows-clockwise')} Generate cycles now</button>` : ''}
        <button class="btn ghost" data-act="export">${icon('microsoft-excel-logo')} Export</button>
      </div>
    </div>
    <div class="filters">
      <input type="search" placeholder="Search obligation or period" value="${state.q}" data-f="q">
      <select data-f="fy">${options(fys, state.fy, { blank: 'All years' })}</select>
      <select data-f="regulator">${options(s.regulators, state.regulator, { blank: 'All regulators' })}</select>
      <select data-f="importance">${options(s.importance.map(i => ({ value: i.key, label: i.label })), state.importance, { blank: 'All importance' })}</select>
      <select data-f="owner">${userOptions(state.owner, { blank: 'All owners' })}</select>
    </div>
    <div class="tabs">${[['open', 'Open'], ['behind', 'Overdue / behind'], ['completed', 'Completed'], ['all', 'All']].map(([k, l]) => html`<button class="tab ${state.tab === k ? 'active' : ''}" data-tab="${k}">${l} <span class="n ${k === 'behind' && tabs[k].length ? 'hot' : ''}">${tabs[k].length}</span></button>`)}</div>
    <div class="card">${rows.length ? html`<div class="table-wrap"><table class="table responsive">
      <thead><tr><th>Obligation</th><th>Period</th><th>Statutory due</th><th style="min-width:140px">Progress</th><th>Current step</th><th>Status</th><th>Importance</th></tr></thead>
      <tbody>${rows.map(i => {
        const x = infos.get(i.id);
        return html`<tr class="click" data-href="#/instance/${encodeURIComponent(i.id)}">
          <td class="title"><a href="#/instance/${encodeURIComponent(i.id)}">${i.obligationName}</a><span class="sub">${i.regulator}</span></td>
          <td class="nowrap">${i.periodLabel}</td>
          <td>${dueLabel(i.dueDate, i.status === 'open' ? 'open' : 'done')}${i.extensions?.length ? html`<span class="tag">extended</span>` : ''}</td>
          <td>${progressBar(x.done, x.total)}<small class="muted">${x.done} of ${x.total} tasks</small></td>
          <td>${x.next ? html`<span>${x.next.name}</span><span class="sub">${personChip(x.next.ownerId)} · ${relDays(x.next.dueDate, today)}</span>` : html`<span class="muted">—</span>`}</td>
          <td><span class="badge tone-${x.status.tone}">${x.status.label}</span></td>
          <td>${importancePill(i.importance)}</td>
        </tr>`;
      })}</tbody></table></div>` : empty('No cycles match these filters.', 'list-checks')}</div>
  </div>`);

  const page = el.firstElementChild;
  on(page, 'click', '[data-tab]', (e, b) => { state.tab = b.dataset.tab; render(el); });
  on(page, 'change', 'select[data-f]', (e, s2) => { state[s2.dataset.f] = s2.value; render(el); });
  let tmr;
  on(page, 'input', 'input[data-f=q]', (e, inp) => { clearTimeout(tmr); tmr = setTimeout(() => { state.q = inp.value; render(el); const n = el.querySelector('input[data-f=q]'); n?.focus(); n?.setSelectionRange(n.value.length, n.value.length); }, 300); });
  on(page, 'click', 'tr[data-href]', (e, tr) => { if (!e.target.closest('a')) location.hash = tr.dataset.href; });
  on(page, 'click', '[data-act=generate]', async () => {
    try { const n = await generateNow(); toast(n ? `${n} new cycle(s) created` : 'Nothing new to create. Cycles are created ' + s.generateAheadDays + ' days before their first task.'); } catch (e) { errorToast(e); }
  });
  on(page, 'click', '[data-act=trigger]', async () => {
    const obs = db.where('obligations', o => o.active && ['event', 'one-time'].includes(o.frequency));
    if (!obs.length) { toast('No active event-based or one-time obligations. Add one under Obligations.', 'err'); return; }
    const v = await formDialog('Start an event-based cycle', [
      { name: 'ob', label: 'Obligation', type: 'select', required: true, options: options(obs.map(o => ({ value: o.id, label: `${o.name} (${FREQUENCIES.find(f => f.key === o.frequency)?.label})` })), '', { blank: 'Select obligation' }) },
      { name: 'date', label: 'Event date (e.g. date of change in director)', type: 'date', required: true, value: today },
      { name: 'label', label: 'Label (optional)', placeholder: 'e.g. Appointment of Mr X' },
    ], { okLabel: 'Start cycle' });
    if (!v) return;
    try { const inst = await instanceActions.trigger(db.get('obligations', v.ob), v.date, v.label); toast(`Cycle created, due ${fmt(inst.dueDate)}`); location.hash = `#/instance/${encodeURIComponent(inst.id)}`; }
    catch (e) { errorToast(e); }
  });
  on(page, 'click', '[data-act=export]', () => exportExcel(`compliance-tracker-${today}`, rows.map(i => {
    const x = infos.get(i.id);
    return { Obligation: i.obligationName, Regulator: i.regulator, Period: i.periodLabel, 'Statutory due': xDate(i.dueDate), 'Original due': xDate(i.originalDueDate), Status: x.status.label, 'Tasks done': x.done, 'Tasks total': x.total, 'Next step': x.next?.name || '', 'Next step owner': x.next ? db.get('users', x.next.ownerId)?.name : '', 'Completed on': xDate(i.completedAt), Importance: i.importance };
  })));
}
