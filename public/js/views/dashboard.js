// Home dashboard: KPIs, penalty exposure, compliance score, on-time trend, status by regulator.
import { db } from '../data.js';
import { html, mount, on, icon, options, importancePill, dueLabel, progressBar, personChip, statusBadge, empty, me, has, $ } from '../ui.js';
import { todayIST, addDays, diffDays, fmt, fyStartYear, fyLabel, parse, ymd, addMonths, monthName } from '../shared/dates.js';
import { isClosed } from '../shared/defaults.js';
import { complianceScore } from '../shared/engine.js';

const state = { fy: '', regulator: '', importance: '' };

function filtered() {
  const s = db.settings();
  const fyM = s.fyStartMonth || 4;
  const insts = db.all('instances').filter(i => i.status !== 'cancelled' && i.dueDate &&
    (!state.fy || String(fyStartYear(i.dueDate, fyM)) === state.fy) &&
    (!state.regulator || i.regulator === state.regulator) &&
    (!state.importance || i.importance === state.importance));
  const ids = new Set(insts.map(i => i.id));
  const tasks = db.all('tasks').filter(t => ids.has(t.instanceId));
  return { insts, tasks, fyM };
}

export async function render(el) {
  const s = db.settings();
  const today = todayIST();
  const fyMonth = s.fyStartMonth || 4;
  const allFys = [...new Set(db.all('instances').filter(i => i.dueDate).map(i => fyStartYear(i.dueDate, fyMonth)))].sort((a, b) => b - a);
  const { insts, tasks } = filtered();
  const instById = Object.fromEntries(insts.map(i => [i.id, i]));
  const obById = Object.fromEntries(db.all('obligations').map(o => [o.id, o]));
  const openInst = insts.filter(i => i.status !== 'completed');
  const openTasks = tasks.filter(t => !isClosed(t) && t.dueDate && instById[t.instanceId]?.status !== 'completed');

  const tasks7 = openTasks.filter(t => t.dueDate >= today && t.dueDate <= addDays(today, 7));
  const cyc30 = openInst.filter(i => i.dueDate >= today && i.dueDate <= addDays(today, 30));
  const cyc90 = openInst.filter(i => i.dueDate >= today && i.dueDate <= addDays(today, 90));
  const overdueTasks = openTasks.filter(t => t.dueDate < today);
  const overdueInst = openInst.filter(i => i.dueDate < today);

  // Score: FY to date (selected FY or current)
  const fyY = state.fy ? Number(state.fy) : fyStartYear(today, fyMonth);
  const fyStart = ymd(fyY, fyMonth, 1);
  const fyEnd = addDays(ymd(fyY + 1, fyMonth, 1), -1);
  const score = complianceScore(insts, fyStart, fyEnd, today);

  // Penalty exposure: overdue cycles + cycles with overdue tasks
  const expo = new Map();
  overdueInst.forEach(i => expo.set(i.id, { inst: i, days: diffDays(today, i.dueDate), kind: 'Statutory due date passed', tasks: [] }));
  overdueTasks.forEach(t => {
    const i = instById[t.instanceId]; if (!i) return;
    const e = expo.get(i.id) || { inst: i, days: 0, kind: 'Internal task deadlines missed', tasks: [] };
    e.tasks.push(t); expo.set(i.id, e);
  });
  const exposure = [...expo.values()].sort((a, b) => b.days - a.days || b.tasks.length - a.tasks.length);

  // On time vs late, last 12 months by completion month
  const tp = parse(today);
  const months = Array.from({ length: 12 }, (_, k) => addMonths(tp.y, tp.m, k - 11));
  const bars = months.map(({ y, m }) => {
    const key = `${y}-${String(m).padStart(2, '0')}`;
    const done = insts.filter(i => i.status === 'completed' && (i.completedAt || '').startsWith(key));
    return { label: `${monthName(m)} ${String(y).slice(2)}`, onTime: done.filter(i => i.onTime).length, late: done.filter(i => !i.onTime).length };
  });
  const maxBar = Math.max(1, ...bars.map(b => b.onTime + b.late));

  // Status by regulator
  const regs = [...new Set(insts.map(i => i.regulator || 'Other'))].sort();
  const regRows = regs.map(r => {
    const ri = insts.filter(i => (i.regulator || 'Other') === r && i.dueDate <= addDays(today, 90));
    const done = ri.filter(i => i.status === 'completed').length;
    const over = ri.filter(i => i.status !== 'completed' && (i.dueDate < today || tasks.some(t => t.instanceId === i.id && !isClosed(t) && t.dueDate < today))).length;
    return { r, done, over, open: ri.length - done - over, total: ri.length };
  }).filter(x => x.total);
  const maxReg = Math.max(1, ...regRows.map(x => x.total));

  const upcoming = [...cyc30].sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const myTasks = db.all('tasks').filter(t => t.ownerId === me()?.id && !isClosed(t) && t.dueDate).sort((a, b) => a.dueDate.localeCompare(b.dueDate)).slice(0, 6);
  const showMine = has('member', 'reviewer', 'lead') && myTasks.length;

  const kpi = (label, val, sub, ico, cls = '', href = '') => html`
    <${href ? 'a' : 'div'} class="card kpi ${cls}" ${href ? html`href="${href}"` : ''}>
      <span class="kpi-label">${icon(ico)} ${label}</span><span class="kpi-val">${val}</span><span class="kpi-sub">${sub}</span>
    </${href ? 'a' : 'div'}>`;

  mount(el, html`<div class="page">
    <div class="page-head">
      <div><div class="eyebrow">Overview</div><h1>Compliance Dashboard</h1><div class="sub">As of ${fmt(today)} · ${openInst.length} open cycles</div></div>
      <div class="actions filters" style="margin:0">
        <select data-f="fy" aria-label="Financial year">${options(allFys.map(y => ({ value: String(y), label: fyLabel(y, fyMonth) })), state.fy, { blank: 'All years' })}</select>
        <select data-f="regulator" aria-label="Regulator">${options(s.regulators, state.regulator, { blank: 'All regulators' })}</select>
        <select data-f="importance" aria-label="Importance">${options(s.importance.map(i => ({ value: i.key, label: i.label })), state.importance, { blank: 'All importance' })}</select>
      </div>
    </div>

    <div class="grid g4">
      ${kpi('Tasks due in 7 days', tasks7.length, 'Open tasks, by task deadline', 'clock', tasks7.length ? 'warn-k' : '', '#/cycles')}
      ${kpi('Cycles due in 30 days', cyc30.length, 'By statutory due date', 'calendar-check', '', '#/calendar')}
      ${kpi('Cycles due in 90 days', cyc90.length, 'By statutory due date', 'calendar-blank', '', '#/calendar')}
      ${kpi('Overdue tasks', overdueTasks.length, `${overdueInst.length} cycle(s) past statutory due date`, 'warning-circle', overdueTasks.length ? 'alert-k' : 'ok-k', '#/cycles')}
    </div>

    <div class="grid g-2-1 mt16">
      <div class="card">
        <div class="card-head"><h2>${icon('warning')} Overdue & penalty exposure</h2><a href="#/reports" class="small">Full report</a></div>
        <div class="card-body flush">${exposure.length ? html`<div class="table-wrap"><table class="table">
          <thead><tr><th>Obligation</th><th>Statutory due</th><th>Overdue</th><th>Penalty</th></tr></thead>
          <tbody>${exposure.slice(0, 8).map(e => html`<tr class="click overdue" data-href="#/instance/${encodeURIComponent(e.inst.id)}">
            <td class="title"><b>${e.inst.obligationName}</b><span class="sub">${e.inst.periodLabel} · ${e.kind}</span></td>
            <td>${dueLabel(e.inst.dueDate, 'open')}</td>
            <td class="nowrap">${e.days ? html`<b style="color:var(--err)">${e.days} days</b>` : ''}${e.tasks.length ? html`<span class="sub">${e.tasks.length} task(s) late</span>` : ''}</td>
            <td class="small">${obById[e.inst.obligationId]?.penalty || '—'}</td></tr>`)}</tbody></table></div>` : empty('Nothing overdue. Nice work.')}
        </div>
      </div>
      <div class="card">
        <div class="card-head"><h2>Compliance score</h2><span class="tag">${fyLabel(fyY, fyMonth)} to date</span></div>
        <div class="card-body">
          <div class="score-ring">${score.pct == null ? '—' : `${score.pct}%`}</div>
          <p class="muted">${score.onTime} of ${score.total} cycles due so far were completed on time.</p>
          <div class="alert alert-info small">${icon('info')}<div>Formula: on-time cycles ÷ cycles due so far. To be agreed with the team.</div></div>
        </div>
      </div>
    </div>

    <div class="grid g2 mt16">
      <div class="card">
        <div class="card-head"><h2>Completed on time vs late</h2>
          <div class="legend"><span><i style="background:var(--blue)"></i>On time</span><span><i style="background:#E15800"></i>Late</span></div></div>
        <div class="card-body"><div class="bars">${bars.map(b => html`<div class="col" title="${b.label}: ${b.onTime} on time, ${b.late} late">
          <div class="stackbar" style="height:${((b.onTime + b.late) / maxBar) * 100}%">
            <i style="background:var(--blue);flex:${b.onTime}"></i><i style="background:#E15800;flex:${b.late}"></i></div>
          <small>${b.label}</small></div>`)}</div></div>
      </div>
      <div class="card">
        <div class="card-head"><h2>Status by regulator</h2>
          <div class="legend"><span><i style="background:var(--ok)"></i>Done</span><span><i style="background:var(--blue-mid)"></i>Open</span><span><i style="background:var(--err)"></i>Overdue</span></div></div>
        <div class="card-body">${regRows.length ? regRows.map(x => html`<div class="hbar">
          <span class="nowrap" style="overflow:hidden;text-overflow:ellipsis">${x.r}</span>
          <span class="track" style="width:${(x.total / maxReg) * 100}%">
            <i style="background:var(--ok);flex:${x.done}"></i><i style="background:var(--blue-mid);flex:${x.open}"></i><i style="background:var(--err);flex:${x.over}"></i></span>
          <span class="small muted right">${x.done}/${x.total}</span></div>`) : empty('No cycles yet.')}
          <p class="small muted mt16">Cycles due up to 90 days ahead.</p></div>
      </div>
    </div>

    <div class="grid ${showMine ? 'g-2-1' : ''} mt16">
      <div class="card">
        <div class="card-head"><h2>Upcoming statutory due dates</h2><span class="small muted">Next 30 days</span></div>
        <div class="card-body flush">${upcoming.length ? html`<div class="table-wrap"><table class="table">
          <thead><tr><th>Obligation</th><th>Regulator</th><th>Importance</th><th>Due</th><th style="width:140px">Progress</th></tr></thead>
          <tbody>${upcoming.map(i => {
            const it = tasks.filter(t => t.instanceId === i.id);
            const d = it.filter(isClosed).length;
            return html`<tr class="click" data-href="#/instance/${encodeURIComponent(i.id)}">
              <td class="title"><b>${i.obligationName}</b><span class="sub">${i.periodLabel}</span></td>
              <td><span class="tag">${i.regulator}</span></td><td>${importancePill(i.importance)}</td>
              <td>${dueLabel(i.dueDate, 'open')}</td><td>${progressBar(d, it.length)}<span class="sub">${d} of ${it.length} tasks</span></td></tr>`;
          })}</tbody></table></div>` : empty('Nothing due in the next 30 days.', 'calendar-check')}</div>
      </div>
      ${showMine ? html`<div class="card">
        <div class="card-head"><h2>My next tasks</h2><a href="#/my" class="small">All my tasks</a></div>
        <div class="card-body flush"><table class="table"><tbody>${myTasks.map(t => html`<tr class="click" data-href="#/task/${encodeURIComponent(t.id)}">
          <td class="title"><b>${t.name}</b><span class="sub">${instById[t.instanceId]?.obligationName || db.get('instances', t.instanceId)?.obligationName || ''}</span>${statusBadge(t.status)}</td>
          <td>${dueLabel(t.dueDate, t.status)}</td></tr>`)}</tbody></table></div>
      </div>` : ''}
    </div>
  </div>`);

  const page = el.firstElementChild;
  on(page, 'change', '[data-f]', (e, s2) => { state[s2.dataset.f] = s2.value; render(el); });
  on(page, 'click', 'tr[data-href]', (e, tr) => { location.hash = tr.dataset.href; });
}
