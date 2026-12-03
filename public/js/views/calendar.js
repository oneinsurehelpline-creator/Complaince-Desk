// Compliance Calendar: month view and year heatmap.
import { db } from '../data.js';
import { html, mount, on, icon, options, userOptions, importanceInfo, openModal, statusBadge, userName } from '../ui.js';
import { todayIST, parse, ymd, addDays, addMonths, dow, lastDayOfMonth, monthName, fmt } from '../shared/dates.js';
import { isClosed } from '../shared/defaults.js';

const state = { view: 'month', y: null, m: null, show: 'both', regulator: '', owner: '', importance: '' };
const DOW = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function items(from, to) {
  const today = todayIST();
  const insts = db.all('instances').filter(i => i.status !== 'cancelled' &&
    (!state.regulator || i.regulator === state.regulator) && (!state.importance || i.importance === state.importance));
  const instById = Object.fromEntries(insts.map(i => [i.id, i]));
  const out = [];
  if (state.show !== 'tasks') {
    insts.filter(i => i.dueDate >= from && i.dueDate <= to && (!state.owner || db.where('tasks', t => t.instanceId === i.id && t.ownerId === state.owner).length))
      .forEach(i => out.push({
        date: i.dueDate, kind: 'statutory', href: `#/instance/${encodeURIComponent(i.id)}`, label: `${i.obligationName} – ${i.periodLabel}`,
        imp: i.importance, cls: i.status === 'completed' ? 'done' : i.dueDate < today ? 'over' : '', sub: 'Statutory due date',
      }));
  }
  if (state.show !== 'statutory') {
    db.all('tasks').filter(t => t.dueDate >= from && t.dueDate <= to && instById[t.instanceId] && (!state.owner || t.ownerId === state.owner))
      .forEach(t => out.push({
        date: t.dueDate, kind: 'task', href: `#/task/${encodeURIComponent(t.id)}`, label: t.name, imp: t.importance, status: t.status,
        cls: isClosed(t) ? 'done' : t.dueDate < today ? 'over' : '', sub: `${instById[t.instanceId].obligationName} · ${userName(t.ownerId)}`,
      }));
  }
  return out.sort((a, b) => (a.kind === 'statutory' ? 0 : 1) - (b.kind === 'statutory' ? 0 : 1) || a.label.localeCompare(b.label));
}

const itemHtml = it => html`<a class="cal-item ${it.cls} ${it.kind === 'statutory' ? 'statutory' : ''}" href="${it.href}" style="--c:${importanceInfo(it.imp).color}" title="${it.label} — ${it.sub}">${it.kind === 'statutory' ? icon('flag') : ''} ${it.label}</a>`;

export async function render(el) {
  const s = db.settings();
  const today = todayIST();
  if (state.y == null) { const p = parse(today); state.y = p.y; state.m = p.m; }
  const holidays = Object.fromEntries((s.holidays || []).map(h => [h.date, h.name]));
  const weekend = s.weekendDays || [0];

  let body, title;
  const byDate = {};
  if (state.view === 'month') {
    title = `${monthName(state.m)} ${state.y}`;
    const first = ymd(state.y, state.m, 1);
    const start = addDays(first, -((dow(first) + 6) % 7));
    const last = ymd(state.y, state.m, lastDayOfMonth(state.y, state.m));
    const end = addDays(last, 6 - ((dow(last) + 6) % 7));
    items(start, end).forEach(it => (byDate[it.date] ||= []).push(it));
    const days = [];
    for (let d = start; d <= end; d = addDays(d, 1)) days.push(d);
    body = html`<div class="card"><div class="cal-grid">
      ${DOW.map(d => html`<div class="cal-dow">${d}</div>`)}
      ${days.map(d => {
        const list = byDate[d] || [];
        const cls = [parse(d).m !== state.m ? 'other' : '', d === today ? 'today' : '', weekend.includes(dow(d)) ? 'weekend' : '', holidays[d] ? 'holiday' : ''].join(' ');
        return html`<div class="cal-day ${cls}" title="${holidays[d] || ''}">
          <span class="num">${parse(d).d}</span>
          ${holidays[d] ? html`<small class="muted" style="font-size:11px">${holidays[d]}</small>` : ''}
          ${list.slice(0, 4).map(itemHtml)}
          ${list.length > 4 ? html`<button class="link cal-more" data-act="more" data-d="${d}">+${list.length - 4} more</button>` : ''}
        </div>`;
      })}
    </div></div>`;
  } else {
    title = `${state.y}`;
    const from = ymd(state.y, 1, 1), to = ymd(state.y, 12, 31);
    items(from, to).forEach(it => (byDate[it.date] ||= []).push(it));
    const max = Math.max(1, ...Object.values(byDate).map(l => l.length));
    const shade = n => { const r = n / max; return r > .75 ? 'var(--heat-4)' : r > .5 ? 'var(--heat-3)' : r > .25 ? 'var(--heat-2)' : 'var(--heat-1)'; };
    const monthCount = m => Object.entries(byDate).filter(([d]) => parse(d).m === m).reduce((a, [, l]) => a + l.length, 0);
    body = html`<div class="card"><div class="card-body">
      <div class="row between mb16"><span class="small muted">Darker = more due that day. Click a day to open the month.</span>
        <span class="heat-legend">Fewer <i style="background:var(--heat-1)"></i><i style="background:var(--heat-2)"></i><i style="background:var(--heat-3)"></i><i style="background:var(--heat-4)"></i> More</span></div>
      <div class="year-grid">${Array.from({ length: 12 }, (_, k) => k + 1).map(m => {
        const first = ymd(state.y, m, 1);
        const pad = (dow(first) + 6) % 7;
        return html`<div class="mini-month"><h4>${monthName(m)} <small class="muted">${monthCount(m)} items</small></h4>
          <div class="mini-grid">${DOW.map(d => html`<span>${d[0]}</span>`)}${Array.from({ length: pad }, () => html`<span></span>`)}
          ${Array.from({ length: lastDayOfMonth(state.y, m) }, (_, i) => {
            const d = ymd(state.y, m, i + 1); const n = (byDate[d] || []).length;
            return n ? html`<span class="has" style="background:${shade(n)}" data-act="day" data-d="${d}" title="${fmt(d)}: ${n} item(s)">${i + 1}</span>`
              : html`<span data-act="day" data-d="${d}" style="cursor:pointer">${i + 1}</span>`;
          })}</div></div>`;
      })}</div></div></div>`;
  }

  mount(el, html`<div class="page">
    <div class="page-head">
      <div><div class="eyebrow">Planning</div><h1>Compliance Calendar</h1><div class="sub">Statutory due dates (${icon('flag')}) and task deadlines</div></div>
      <div class="actions">
        <div class="tabs" style="margin:0;border:0">
          <button class="tab ${state.view === 'month' ? 'active' : ''}" data-act="view" data-v="month">Month</button>
          <button class="tab ${state.view === 'year' ? 'active' : ''}" data-act="view" data-v="year">Year</button>
        </div>
      </div>
    </div>
    <div class="filters">
      <select data-f="show" aria-label="Show">${options([{ value: 'both', label: 'Show: due dates & tasks' }, { value: 'statutory', label: 'Show: statutory due dates' }, { value: 'tasks', label: 'Show: tasks' }], state.show)}</select>
      <select data-f="regulator" aria-label="Regulator">${options(s.regulators, state.regulator, { blank: 'All regulators' })}</select>
      <select data-f="owner" aria-label="Owner">${userOptions(state.owner, { blank: 'All owners' })}</select>
      <select data-f="importance" aria-label="Importance">${options(s.importance.map(i => ({ value: i.key, label: i.label })), state.importance, { blank: 'All importance' })}</select>
    </div>
    <div class="cal-toolbar">
      <button class="icon-btn" data-act="prev" aria-label="Previous">${icon('caret-left')}</button>
      <h2>${title}</h2>
      <button class="icon-btn" data-act="next" aria-label="Next">${icon('caret-right')}</button>
      <button class="btn ghost sm" data-act="today">Today</button>
      <span class="spacer"></span>
      <span class="legend">${s.importance.map(i => html`<span><i style="background:${i.color}"></i>${i.label}</span>`)}<span><i style="background:var(--amber)"></i>Holiday</span></span>
    </div>
    ${body}
  </div>`);

  const page = el.firstElementChild;
  const re = () => render(el);
  on(page, 'change', '[data-f]', (e, t) => { state[t.dataset.f] = t.value; re(); });
  on(page, 'click', '[data-act=view]', (e, t) => { state.view = t.dataset.v; re(); });
  on(page, 'click', '[data-act=prev]', () => { if (state.view === 'year') state.y--; else Object.assign(state, addMonths(state.y, state.m, -1)); re(); });
  on(page, 'click', '[data-act=next]', () => { if (state.view === 'year') state.y++; else Object.assign(state, addMonths(state.y, state.m, 1)); re(); });
  on(page, 'click', '[data-act=today]', () => { const p = parse(todayIST()); state.y = p.y; state.m = p.m; re(); });
  on(page, 'click', '[data-act=day]', (e, t) => { const p = parse(t.dataset.d); state.y = p.y; state.m = p.m; state.view = 'month'; re(); });
  on(page, 'click', '[data-act=more]', (e, t) => {
    const list = byDate[t.dataset.d] || [];
    const { close } = openModal({
      title: `${fmt(t.dataset.d)} · ${list.length} items`,
      body: html`<div class="stack">${list.map(it => html`<a class="cal-item ${it.cls}" href="${it.href}" style="--c:${importanceInfo(it.imp).color};white-space:normal;font-size:12px">
        <b>${it.kind === 'statutory' ? icon('flag') : ''} ${it.label}</b><br><span>${it.sub}</span> ${it.status ? statusBadge(it.status) : ''}</a>`)}</div>`,
    });
    // close modal when navigating
    setTimeout(() => document.querySelectorAll('.modal .cal-item').forEach(a => a.addEventListener('click', () => close())), 0);
  });
}
