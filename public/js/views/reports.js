// Reports & exports: task export, status report, certificate draft, overdue/penalty, person-wise performance.
import { db } from '../data.js';
import { html, mount, on, icon, options, empty, errorToast, userName, statusBadge, importancePill } from '../ui.js';
import { todayIST, fmt, diffDays, addDays, fyStartYear, fyLabel, ymd, parse, addMonths, monthName, lastDayOfMonth } from '../shared/dates.js';
import { isClosed, TASK_STATUS } from '../shared/defaults.js';
import { fileHref } from '../files.js';
import { exportExcel } from '../excel.js';

const TABS = [
  { key: 'tasks', label: 'Task export', icon: 'file-xls' },
  { key: 'status', label: 'Status report', icon: 'chart-bar' },
  { key: 'cert', label: 'Certificate draft', icon: 'seal-check' },
  { key: 'overdue', label: 'Overdue & penalty', icon: 'warning' },
  { key: 'people', label: 'Person-wise performance', icon: 'users' },
];
const state = { tab: 'status', fy: '', regulator: '', status: '', period: '', quarter: '' };

const fyM = () => db.settings().fyStartMonth || 4;
const instMap = () => Object.fromEntries(db.all('instances').map(i => [i.id, i]));
const obMap = () => Object.fromEntries(db.all('obligations').map(o => [o.id, o]));
const doneDate = t => (t.submittedAt || t.completedAt || '').slice(0, 10);

function quarterOptions() {
  const m0 = fyM(); const today = todayIST(); const cur = fyStartYear(today, m0);
  const out = [];
  for (const y of [cur, cur - 1]) for (let q = 4; q >= 1; q--) {
    const s = addMonths(y, m0, (q - 1) * 3); const e = addMonths(s.y, s.m, 2);
    const from = ymd(s.y, s.m, 1); if (from > today) continue;
    out.push({ value: `Q|${from}|${ymd(e.y, e.m, lastDayOfMonth(e.y, e.m))}`, label: `Q${q} ${fyLabel(y, m0)}` });
  }
  return out;
}
function monthOptions() {
  const p = parse(todayIST());
  return Array.from({ length: 15 }, (_, k) => addMonths(p.y, p.m, -k)).map(({ y, m }) => ({ value: `M|${ymd(y, m, 1)}|${ymd(y, m, lastDayOfMonth(y, m))}`, label: `${monthName(m)} ${y}` }));
}
const periodLabel = v => [...quarterOptions(), ...monthOptions()].find(o => o.value === v)?.label || '';

function cycleStatus(i, today) {
  if (i.status === 'completed') return i.onTime ? { label: 'Completed on time', tone: 'green' } : { label: 'Completed late', tone: 'amber' };
  if (i.status === 'cancelled') return { label: 'Cancelled', tone: 'grey' };
  if (i.dueDate < today) return { label: 'Overdue', tone: 'red' };
  return { label: 'Open (not yet due)', tone: 'blue' };
}
const badge = s => html`<span class="badge tone-${s.tone}">${s.label}</span>`;

// ------------------------------------------------------------------ sections
function tasksSection() {
  const s = db.settings(); const m0 = fyM(); const insts = instMap();
  const fys = [...new Set(db.all('instances').map(i => fyStartYear(i.dueDate, m0)))].sort((a, b) => b - a);
  const rows = db.all('tasks').filter(t => {
    const i = insts[t.instanceId]; if (!i) return false;
    return (!state.fy || String(fyStartYear(i.dueDate, m0)) === state.fy) && (!state.regulator || i.regulator === state.regulator) && (!state.status || t.status === state.status);
  });
  const view = html`<div class="card"><div class="card-head"><h2>Export all tasks to Excel</h2></div><div class="card-body">
    <p class="muted">One row per task with owner, reviewer, deadline, status, captured fields (SRN, ARN…) and file links.</p>
    <div class="filters">
      <select data-f="fy">${options(fys.map(y => ({ value: String(y), label: fyLabel(y, m0) })), state.fy, { blank: 'All years' })}</select>
      <select data-f="regulator">${options(s.regulators, state.regulator, { blank: 'All regulators' })}</select>
      <select data-f="status">${options(Object.entries(TASK_STATUS).map(([k, v]) => ({ value: k, label: v.label })), state.status, { blank: 'All statuses' })}</select>
      <button class="btn primary" data-act="x-tasks">${icon('file-xls')} Export ${rows.length} task(s)</button>
    </div></div></div>`;
  const exp = () => {
    const labels = Object.fromEntries(s.customFields.map(f => [f.key, f.label]));
    exportExcel(`Tasks_${todayIST()}`, rows.map(t => {
      const i = insts[t.instanceId];
      const files = db.where('files', f => f.taskId === t.id && !f.deleted);
      return {
        Obligation: i.obligationName, Period: i.periodLabel, Regulator: i.regulator, Stage: t.stageName, Task: t.name,
        Owner: userName(t.ownerId), Reviewer: t.reviewerId ? userName(t.reviewerId) : '', Importance: t.importance,
        'Task deadline': fmt(t.dueDate), 'Statutory due': fmt(i.dueDate), Status: TASK_STATUS[t.status]?.label || t.status,
        Completed: fmt(doneDate(t) || null), 'On time': isClosed(t) && t.status === 'done' ? (doneDate(t) <= t.dueDate ? 'Yes' : 'No') : '',
        Fields: Object.entries(t.fields || {}).filter(([, v]) => String(v ?? '').trim()).map(([k, v]) => `${labels[k] || k}: ${v}`).join('; '),
        Files: files.map(f => f.docName ? `${f.docName}: ${f.name}` : f.name).join('; '),
        'File links': files.map(fileHref).filter(Boolean).join(' '),
        Notes: [t.blockedReason && `Blocked: ${t.blockedReason}`, t.naReason && `N/A: ${t.naReason}`].filter(Boolean).join('; '),
      };
    }));
  };
  return { view, exp };
}

function statusSection(today) {
  const opts = [...quarterOptions(), ...monthOptions()];
  if (!state.period) state.period = monthOptions()[0].value;
  const [, from, to] = state.period.split('|');
  const insts = db.all('instances').filter(i => i.status !== 'cancelled' && i.dueDate >= from && i.dueDate <= to);
  const st = insts.map(i => ({ i, s: cycleStatus(i, today) }));
  const count = l => st.filter(x => x.s.label === l).length;
  const regs = [...new Set(insts.map(i => i.regulator))].sort();
  const view = html`
    <div class="card no-print"><div class="card-body"><div class="filters" style="margin:0">
      <select data-f="period">${html`<optgroup label="Quarters">${options(quarterOptions(), state.period)}</optgroup><optgroup label="Months">${options(monthOptions(), state.period)}</optgroup>`}</select>
      <button class="btn ghost" data-act="print">${icon('printer')} Print / PDF</button>
      <button class="btn ghost" data-act="x-status">${icon('file-xls')} Excel</button>
    </div></div></div>
    <div class="card mt16"><div class="card-body">
      <div class="eyebrow">Compliance Status Report</div><h2>${db.settings().orgName} · ${opts.find(o => o.value === state.period)?.label}</h2>
      <p class="muted small">Cycles with a statutory due date from ${fmt(from)} to ${fmt(to)}. Generated ${fmt(today)}.</p>
      <div class="grid g4 mt16">
        <div class="card kpi"><span class="kpi-label">Due in period</span><span class="kpi-val">${insts.length}</span></div>
        <div class="card kpi ok-k"><span class="kpi-label">Completed on time</span><span class="kpi-val">${count('Completed on time')}</span></div>
        <div class="card kpi warn-k"><span class="kpi-label">Completed late</span><span class="kpi-val">${count('Completed late')}</span></div>
        <div class="card kpi ${count('Overdue') ? 'alert-k' : ''}"><span class="kpi-label">Overdue / open</span><span class="kpi-val">${count('Overdue')} / ${count('Open (not yet due)')}</span></div>
      </div>
      ${regs.length ? regs.map(r => html`<h3 class="mt24 mb8">${r}</h3><div class="table-wrap"><table class="table">
        <thead><tr><th>Obligation</th><th>Period</th><th>Statutory due</th><th>Completed</th><th>Status</th></tr></thead>
        <tbody>${st.filter(x => x.i.regulator === r).sort((a, b) => a.i.dueDate.localeCompare(b.i.dueDate)).map(({ i, s }) => html`<tr>
          <td class="title"><a href="#/instance/${encodeURIComponent(i.id)}">${i.obligationName}</a></td><td>${i.periodLabel}</td>
          <td class="nowrap">${fmt(i.dueDate)}${(i.extensions || []).length ? html` <span class="tag">extended</span>` : ''}</td>
          <td class="nowrap">${fmt(i.completedAt)}</td><td>${badge(s)}</td></tr>`)}</tbody></table></div>`) : empty('No cycles were due in this period.')}
    </div></div>`;
  const exp = () => exportExcel(`Compliance_Status_${periodLabel(state.period).replace(/\s+/g, '_')}`, st.map(({ i, s }) => ({
    Regulator: i.regulator, Obligation: i.obligationName, Period: i.periodLabel, 'Statutory due': fmt(i.dueDate),
    'Original due': fmt(i.originalDueDate), Completed: fmt(i.completedAt), Status: s.label,
  })));
  return { view, exp };
}

function certSection(today) {
  const q = quarterOptions();
  if (!state.quarter || !q.some(o => o.value === state.quarter)) state.quarter = q[0]?.value || '';
  const [, from, to] = state.quarter.split('|');
  const label = q.find(o => o.value === state.quarter)?.label || '';
  const insts = db.all('instances').filter(i => i.status !== 'cancelled' && i.dueDate >= from && i.dueDate <= to);
  const obs = db.all('obligations').filter(o => o.active || insts.some(i => i.obligationId === o.id)).sort((a, b) => a.regulator.localeCompare(b.regulator) || a.name.localeCompare(b.name));
  const rows = obs.map(o => {
    const its = insts.filter(i => i.obligationId === o.id);
    return { o, its, status: its.length ? its.map(i => `${i.periodLabel}: ${cycleStatus(i, today).label}`).join('; ') : 'No filing due this quarter' };
  });
  const exceptions = insts.filter(i => !(i.status === 'completed' && i.onTime));
  const org = db.settings().orgName;
  const view = html`
    <div class="card no-print"><div class="card-body"><div class="filters" style="margin:0">
      <select data-f="quarter">${options(q, state.quarter)}</select>
      <button class="btn ghost" data-act="print">${icon('printer')} Print / PDF</button>
      <button class="btn ghost" data-act="x-cert">${icon('file-xls')} Excel</button>
    </div></div></div>
    <div class="card mt16"><div class="card-body">
      <div class="alert alert-warn no-print mb16">${icon('warning')}<div>Draft for review by the Company Secretary / Compliance Officer before it goes to the Board. Check every line against the records.</div></div>
      <div class="eyebrow">Draft · Board compliance certificate</div><h2>Compliance certificate for ${label}</h2>
      <p class="mt16">We have reviewed the statutory and regulatory compliances applicable to ${org} for the quarter ${label} (${fmt(from)} to ${fmt(to)}).
      ${exceptions.length ? `To the best of our knowledge, the Company has complied with all applicable requirements during the quarter, except for the ${exceptions.length} item(s) listed below as delayed or pending.`
        : 'To the best of our knowledge, the Company has complied with all applicable requirements due during the quarter, within the prescribed timelines.'}</p>
      ${exceptions.length ? html`<ul>${exceptions.map(i => html`<li><b>${i.obligationName}</b> (${i.periodLabel}) – due ${fmt(i.dueDate)} – ${cycleStatus(i, today).label}${i.completedAt ? `, completed ${fmt(i.completedAt)}` : ''}</li>`)}</ul>` : ''}
      <div class="table-wrap mt16"><table class="table">
        <thead><tr><th>Regulator</th><th>Obligation</th><th>Frequency</th><th>Status this quarter</th></tr></thead>
        <tbody>${rows.map(r => html`<tr><td>${r.o.regulator}</td><td class="title"><b>${r.o.name}</b></td><td>${r.o.frequency}</td>
          <td>${r.its.length ? r.its.map(i => html`<div>${i.periodLabel}: ${badge(cycleStatus(i, today))}</div>`) : html`<span class="muted">No filing due this quarter</span>`}</td></tr>`)}</tbody></table></div>
      <p class="mt24">Place: ____________ &nbsp;&nbsp; Date: ____________</p>
      <p>Signature: ______________________ &nbsp;(Compliance Officer / Company Secretary)</p>
    </div></div>`;
  const exp = () => exportExcel(`Compliance_Certificate_${label.replace(/\s+/g, '_')}`, rows.map(r => ({ Regulator: r.o.regulator, Obligation: r.o.name, Frequency: r.o.frequency, 'Status this quarter': r.status })));
  return { view, exp };
}

function overdueSection(today) {
  const insts = instMap(); const obs = obMap();
  const rows = db.all('tasks').filter(t => !isClosed(t) && t.dueDate && t.dueDate < today && insts[t.instanceId] && insts[t.instanceId].status === 'open')
    .map(t => ({ t, i: insts[t.instanceId], o: obs[t.obligationId], days: diffDays(today, t.dueDate), statPassed: insts[t.instanceId].dueDate < today }))
    .sort((a, b) => b.days - a.days);
  const view = html`<div class="card"><div class="card-head"><h2>Overdue tasks & penalty exposure</h2>
      <div class="row no-print"><button class="btn ghost sm" data-act="print">${icon('printer')} Print</button><button class="btn ghost sm" data-act="x-overdue">${icon('file-xls')} Excel</button></div></div>
    <div class="card-body flush">${rows.length ? html`<div class="table-wrap"><table class="table responsive">
      <thead><tr><th>Task</th><th>Owner</th><th>Importance</th><th>Deadline</th><th>Days overdue</th><th>Statutory due</th><th>Penalty</th></tr></thead>
      <tbody>${rows.map(r => html`<tr class="overdue">
        <td class="title"><a href="#/task/${encodeURIComponent(r.t.id)}">${r.t.name}</a><span class="sub">${r.i.obligationName} · ${r.i.periodLabel}</span></td>
        <td class="nowrap">${userName(r.t.ownerId)}</td><td>${importancePill(r.t.importance)}</td>
        <td class="nowrap">${fmt(r.t.dueDate)}</td><td><b style="color:var(--err)">${r.days}</b></td>
        <td class="nowrap">${fmt(r.i.dueDate)}${r.statPassed ? html` <span class="badge tone-red">passed</span>` : ''}</td>
        <td class="small">${r.o?.penalty || '—'}</td></tr>`)}</tbody></table></div>` : empty('No overdue tasks.')}</div></div>`;
  const exp = () => exportExcel(`Overdue_Penalty_${today}`, rows.map(r => ({
    Obligation: r.i.obligationName, Period: r.i.periodLabel, Regulator: r.i.regulator, Task: r.t.name, Owner: userName(r.t.ownerId),
    Importance: r.t.importance, Status: TASK_STATUS[r.t.status]?.label, 'Task deadline': fmt(r.t.dueDate), 'Days overdue': r.days,
    'Statutory due': fmt(r.i.dueDate), 'Statutory date passed': r.statPassed ? 'Yes' : 'No', Penalty: r.o?.penalty || '',
  })));
  return { view, exp };
}

function peopleSection(today) {
  const m0 = fyM(); const insts = instMap();
  const fys = [...new Set(db.all('tasks').filter(t => t.dueDate).map(t => fyStartYear(t.dueDate, m0)))].sort((a, b) => b - a);
  const tasks = db.all('tasks').filter(t => t.dueDate && insts[t.instanceId]?.status !== 'cancelled' && (!state.fy || String(fyStartYear(t.dueDate, m0)) === state.fy));
  const owners = [...new Set(tasks.map(t => t.ownerId).filter(Boolean))];
  const rows = owners.map(id => {
    const mine = tasks.filter(t => t.ownerId === id);
    const done = mine.filter(t => t.status === 'done');
    const onTime = done.filter(t => doneDate(t) && doneDate(t) <= t.dueDate).length;
    const open = mine.filter(t => !isClosed(t));
    return { id, name: userName(id), total: mine.length, done: done.length, onTime, late: done.length - onTime, open: open.length,
      overdue: open.filter(t => t.dueDate < today).length, pct: done.length ? Math.round((onTime / done.length) * 100) : null };
  }).sort((a, b) => (b.pct ?? -1) - (a.pct ?? -1));
  const view = html`<div class="card"><div class="card-head"><h2>Person-wise performance</h2>
      <div class="row no-print"><select data-f="fy">${options(fys.map(y => ({ value: String(y), label: fyLabel(y, m0) })), state.fy, { blank: 'All years' })}</select>
      <button class="btn ghost sm" data-act="x-people">${icon('file-xls')} Excel</button></div></div>
    <div class="card-body flush">${rows.length ? html`<div class="table-wrap"><table class="table">
      <thead><tr><th>Person</th><th class="right">Tasks</th><th class="right">Done</th><th class="right">On time</th><th class="right">Late</th><th class="right">Open</th><th class="right">Overdue</th><th style="width:160px">On-time %</th></tr></thead>
      <tbody>${rows.map(r => html`<tr><td class="title"><b>${r.name}</b></td><td class="right">${r.total}</td><td class="right">${r.done}</td>
        <td class="right">${r.onTime}</td><td class="right">${r.late}</td><td class="right">${r.open}</td>
        <td class="right">${r.overdue ? html`<b style="color:var(--err)">${r.overdue}</b>` : 0}</td>
        <td>${r.pct == null ? html`<span class="muted">—</span>` : html`<span class="progress"><span style="width:${r.pct}%"></span></span> <small>${r.pct}%</small>`}</td></tr>`)}</tbody></table></div>` : empty('No tasks yet.')}
      <p class="small muted pad">On time = submitted on or before the task deadline. Late approvals by the reviewer don't count against the owner.</p></div></div>`;
  const exp = () => exportExcel(`Performance_${state.fy ? fyLabel(Number(state.fy), m0) : 'all'}`, rows.map(r => ({
    Person: r.name, Tasks: r.total, Done: r.done, 'On time': r.onTime, Late: r.late, Open: r.open, Overdue: r.overdue, 'On-time %': r.pct ?? '',
  })));
  return { view, exp };
}

// ------------------------------------------------------------------ render
export async function render(el) {
  const today = todayIST();
  const sec = { tasks: tasksSection, status: statusSection, cert: certSection, overdue: overdueSection, people: peopleSection }[state.tab](today);
  mount(el, html`<div class="page">
    <div class="page-head">
      <div><div class="eyebrow">Reports</div><h1>Reports & Exports</h1><div class="sub">Board and management reports, Excel exports</div></div>
    </div>
    <div class="tabs no-print">${TABS.map(t => html`<button class="tab ${state.tab === t.key ? 'active' : ''}" data-act="tab" data-t="${t.key}">${icon(t.icon)} ${t.label}</button>`)}</div>
    ${sec.view}
  </div>`);
  const page = el.firstElementChild;
  on(page, 'click', '[data-act=tab]', (e, b) => { state.tab = b.dataset.t; render(el); });
  on(page, 'change', '[data-f]', (e, s) => { state[s.dataset.f] = s.value; render(el); });
  on(page, 'click', '[data-act=print]', () => window.print());
  on(page, 'click', '[data-act^=x-]', () => { try { sec.exp(); } catch (err) { errorToast(err); } });
}
