// Obligation Master (#/obligations): list, filters, edit, duplicate, deactivate, start cycle, Excel import/export.
import { db } from '../data.js';
import {
  html, raw, mount, on, icon, esc, can, toast, errorToast, openModal, formDialog, confirmDialog, field, readForm,
  options, userOptions, importancePill, personChip, userName, empty, dueLabel,
} from '../ui.js';
import { FREQUENCIES, RULE_TYPES } from '../shared/defaults.js';
import { describeRule, periodsFor, dueDateFor } from '../shared/engine.js';
import { makeCalendar, todayIST, addDays, fmt, monthName, isValidDate } from '../shared/dates.js';
import { audit, generateNow, instanceActions } from '../services.js';
import { exportExcel, readExcel } from '../excel.js';

const state = { q: '', regulator: '', category: '', frequency: '', importance: '', owner: '', active: 'active' };
const FREQ_LABEL = Object.fromEntries(FREQUENCIES.map(f => [f.key, f.label]));
const MONTHS = Array.from({ length: 12 }, (_, i) => ({ value: i + 1, label: monthName(i + 1) }));

function nextDueMap() {
  const m = {};
  db.where('instances', i => i.status === 'open' && i.dueDate).forEach(i => {
    if (!m[i.obligationId] || i.dueDate < m[i.obligationId]) m[i.obligationId] = i.dueDate;
  });
  return m;
}

function filtered() {
  const q = state.q.toLowerCase();
  return db.all('obligations').filter(o =>
    (!q || `${o.name} ${o.lawRef || ''} ${o.penalty || ''}`.toLowerCase().includes(q)) &&
    (!state.regulator || o.regulator === state.regulator) &&
    (!state.category || o.category === state.category) &&
    (!state.frequency || o.frequency === state.frequency) &&
    (!state.importance || o.importance === state.importance) &&
    (!state.owner || o.ownerId === state.owner || o.reviewerId === state.owner) &&
    (state.active === 'all' || (state.active === 'active' ? o.active !== false : o.active === false)),
  ).sort((a, b) => (a.regulator || '').localeCompare(b.regulator || '') || a.name.localeCompare(b.name));
}

export async function render(el) {
  const s = db.settings();
  const list = filtered();
  const next = nextDueMap();
  const manage = can.manage();
  const unverified = db.where('obligations', o => o.active !== false && o.verified === false).length;

  mount(el, html`<div class="page">
    <div class="page-head">
      <div><div class="eyebrow">Obligation Master</div><h1>Obligations</h1>
        <div class="sub">${db.all('obligations').length} obligations · what has to be complied with, by whom and when</div></div>
      <div class="actions">
        <button class="btn ghost" data-act="export">${icon('microsoft-excel-logo')} Export</button>
        ${manage ? html`
          <button class="btn ghost" data-act="tpl-dl">${icon('download-simple')} Import template</button>
          <label class="btn ghost">${icon('upload-simple')} Import<input type="file" accept=".xlsx,.xls,.csv" data-act="import" hidden></label>
          <button class="btn ghost" data-act="generate">${icon('arrows-clockwise')} Generate cycles now</button>
          <button class="btn primary" data-act="new">${icon('plus')} New obligation</button>` : ''}
      </div>
    </div>
    ${unverified ? html`<div class="alert alert-warn mb16">${icon('warning')}<div><b>${unverified} active obligation${unverified > 1 ? 's are' : ' is'} unverified.</b>
      Seed due dates are examples from general knowledge – verify each against current MCA/IRDAI/GST/IT rules and tick Verified.</div></div>` : ''}
    <div class="filters">
      <input type="search" placeholder="Search name, law, penalty…" value="${state.q}" data-f="q">
      <select data-f="regulator">${options(s.regulators, state.regulator, { blank: 'All regulators' })}</select>
      <select data-f="category">${options(s.categories, state.category, { blank: 'All categories' })}</select>
      <select data-f="frequency">${options(FREQUENCIES.map(f => ({ value: f.key, label: f.label })), state.frequency, { blank: 'All frequencies' })}</select>
      <select data-f="importance">${options(s.importance.map(i => ({ value: i.key, label: i.label })), state.importance, { blank: 'All importance' })}</select>
      <select data-f="owner">${userOptions(state.owner, { blank: 'Any owner' })}</select>
      <select data-f="active">${options([{ value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive' }, { value: 'all', label: 'Active + inactive' }], state.active)}</select>
    </div>
    <div class="card"><div class="table-wrap">
      ${list.length ? html`<table class="table responsive">
        <thead><tr><th>Obligation</th><th>Regulator</th><th>Frequency</th><th>Due rule</th><th>Importance</th><th>Owner / reviewer</th><th>Next due</th><th>Active</th>${manage ? html`<th></th>` : ''}</tr></thead>
        <tbody>${list.map(o => html`<tr class="click" data-id="${o.id}">
          <td class="title"><b>${o.name}</b>${o.verified === false ? html` <span class="badge tone-amber">Unverified</span>` : ''}
            ${o.lawRef ? html`<span class="sub">${o.lawRef}</span>` : ''}</td>
          <td>${o.regulator}<span class="sub">${o.category || ''}</span></td>
          <td>${FREQ_LABEL[o.frequency] || o.frequency}${o.basis === 'CY' ? html` <span class="tag">CY</span>` : ''}</td>
          <td class="small">${describeRule(o)}</td>
          <td>${importancePill(o.importance)}</td>
          <td>${personChip(o.ownerId)}<span class="sub">Reviewer: ${o.reviewerId ? userName(o.reviewerId) : '—'}</span></td>
          <td>${next[o.id] ? dueLabel(next[o.id]) : html`<span class="muted">—</span>`}</td>
          <td>${manage ? html`<input type="checkbox" data-act="toggle" ${o.active !== false ? raw('checked') : ''} aria-label="Active">` : (o.active !== false ? 'Yes' : 'No')}</td>
          ${manage ? html`<td class="nowrap right">
            ${['event', 'one-time'].includes(o.frequency) && o.active !== false ? html`<button class="btn sm ghost" data-act="start" title="Start a cycle">${icon('play')} Start</button>` : ''}
            <button class="icon-btn sm" data-act="dup" title="Duplicate">${icon('copy')}</button></td>` : ''}
        </tr>`)}</tbody></table>` : empty('No obligations match these filters.', 'scales')}
    </div></div>
  </div>`);

  const page = el.firstElementChild;
  on(page, 'input', '[data-f=q]', (e, t) => { state.q = t.value; clearTimeout(page._t); page._t = setTimeout(() => render(el), 250); });
  on(page, 'change', 'select[data-f]', (e, t) => { state[t.dataset.f] = t.value; render(el); });
  on(page, 'click', 'tr[data-id]', (e, tr) => {
    if (e.target.closest('[data-act], input, button, a')) return;
    editObligation(db.get('obligations', tr.dataset.id), { readOnly: !manage });
  });
  on(page, 'change', '[data-act=toggle]', async (e, t) => {
    const o = db.get('obligations', t.closest('tr').dataset.id);
    const active = t.checked;
    try {
      await db.patch('obligations', o.id, { active });
      await audit('edited', 'obligation', o.id, `${active ? 'Activated' : 'Deactivated'} "${o.name}"`, { before: { active: o.active !== false }, after: { active } });
      toast(`${o.name} ${active ? 'activated' : 'deactivated'}`);
    } catch (err) { errorToast(err); }
  });
  on(page, 'click', '[data-act=dup]', (e, t) => {
    const o = db.get('obligations', t.closest('tr').dataset.id);
    const copy = JSON.parse(JSON.stringify(o)); delete copy.id; copy.name = `Copy of ${o.name}`; copy.active = true;
    editObligation(copy, { isNew: true });
  });
  on(page, 'click', '[data-act=start]', (e, t) => startCycle(db.get('obligations', t.closest('tr').dataset.id)));
  on(page, 'click', '[data-act=new]', () => editObligation(null, { isNew: true }));
  on(page, 'click', '[data-act=generate]', async () => {
    try { const n = await generateNow(); toast(n ? `${n} new cycle(s) generated` : 'No new cycles are due to be generated yet'); }
    catch (err) { errorToast(err); }
  });
  on(page, 'click', '[data-act=export]', () => exportList(list, next));
  on(page, 'click', '[data-act=tpl-dl]', downloadTemplate);
  on(page, 'change', '[data-act=import]', async (e, t) => {
    const f = t.files[0]; t.value = '';
    if (!f) return;
    try { importPreview(await readExcel(f)); } catch (err) { errorToast(err); }
  });
}

// ------------------------------------------------------------------ start cycle
async function startCycle(ob) {
  const isEvent = ob.frequency === 'event';
  const v = await formDialog(`Start cycle – ${ob.name}`, [
    isEvent
      ? { name: 'date', label: `${ob.dueRule?.eventName || 'Event'} date`, type: 'date', required: true, value: todayIST(), help: `Due date = event date + ${ob.dueRule?.days ?? 0} days` }
      : { name: 'date', label: 'Reference date', type: 'date', required: true, value: todayIST(), help: 'One-time obligation – the due date comes from the rule.' },
    { name: 'label', label: 'Label (optional)', placeholder: isEvent ? 'e.g. Appointment of Mr X as director' : 'e.g. Licence renewal 2027' },
  ], { okLabel: 'Start cycle' });
  if (!v) return;
  try {
    const inst = await instanceActions.trigger(ob, v.date, v.label);
    toast(`Cycle started – due ${fmt(inst.dueDate)}`);
    location.hash = `#/instance/${encodeURIComponent(inst.id)}`;
  } catch (err) { errorToast(err); }
}

// ------------------------------------------------------------------ edit modal
function ruleFields(r) {
  r = r || { type: 'fixedDates', dates: [{ d: 30, m: 9 }] };
  const num = (name, label, value, extra = {}) => field({ name, label, type: 'number', value: value ?? '', min: '0', ...extra });
  switch (r.type) {
    case 'fixedDates': {
      const dates = r.dates?.length ? r.dates : [{ d: '', m: 4 }];
      return html`<div class="stack" style="gap:8px">
        <span class="small muted">Due on the first of these dates after the period ends (e.g. 31 Jul / 31 Oct / 31 Jan / 31 May for quarterly TDS).</span>
        ${dates.map(x => html`<div class="row fd-row">
          <input type="number" name="fd_d" min="1" max="31" value="${x.d}" style="width:90px" placeholder="Day" aria-label="Day">
          <select name="fd_m" style="width:140px" aria-label="Month">${options(MONTHS, x.m)}</select>
          <button type="button" class="icon-btn sm" data-act="fd-del" title="Remove">${icon('trash')}</button></div>`)}
        <div><button type="button" class="link" data-act="fd-add">${icon('plus')} Add date</button></div>
        <label class="check"><input type="checkbox" name="r_within" ${r.within ? raw('checked') : ''}> Date falls within the period (e.g. a meeting held by quarter end)</label>
      </div>`;
    }
    case 'dayOfNextMonth': return html`<div class="fld-row">${num('r_day', 'Day of month', r.day ?? 11, { required: true })}${num('r_monthsAfter', 'Months after period end', r.monthsAfter ?? 1, { help: '1 = the month right after the period' })}</div>`;
    case 'daysAfterPeriodEnd': return html`<div class="fld-row">${num('r_days', 'Days after period end', r.days ?? 30, { required: true })}</div>`;
    case 'nthWorkingDay': return html`<div class="fld-row">${num('r_n', 'Working day number', r.n ?? 7, { required: true })}${num('r_monthsAfter', 'Months after period end', r.monthsAfter ?? 1)}</div>`;
    case 'event': return html`<div class="stack" style="gap:10px"><div class="fld-row">
        ${num('r_days', 'Days after event', r.days ?? 30, { required: true })}
        ${field({ name: 'r_eventName', label: 'Event name', value: r.eventName || '', placeholder: 'e.g. AGM' })}</div>
        <div class="fld-row">
          ${field({ name: 'r_est_d', label: 'Planned event – day (optional)', type: 'number', value: r.estimate?.d ?? '', help: 'For recurring event-anchored obligations (e.g. AGM ~30 Sep). Used until the real date is entered.' })}
          ${field({ name: 'r_est_m', label: 'Planned event – month', type: 'select', options: options(MONTHS, r.estimate?.m, { blank: '—' }) })}
        </div></div>`;
    case 'oneTime': return html`<div class="fld-row">${field({ name: 'r_date', label: 'Due date', type: 'date', value: r.date || '', required: true })}</div>`;
    default: return '';
  }
}

const parseDays = s => {
  const a = String(s || '').split(/[,\s;]+/).map(x => x.trim()).filter(Boolean).map(Number).filter(n => Number.isFinite(n) && n >= 0);
  return a.length ? [...new Set(a)].sort((x, y) => y - x) : null;
};
const fmtEsc = e => (e || []).map(x => `${x.after}:${(x.to || []).join('+')}`).join('; ');
function parseEsc(s) {
  const txt = String(s || '').trim();
  if (!txt) return null;
  return txt.split(';').map(p => p.trim()).filter(Boolean).map(p => {
    const [a, b] = p.split(':');
    const to = String(b || '').split('+').map(x => x.trim().toLowerCase()).filter(x => ['owner', 'reviewer', 'lead', 'head', 'admin'].includes(x));
    if (!Number.isFinite(Number(a)) || !to.length) throw new Error(`Escalation "${p}" should look like 3:lead or 1:owner+reviewer`);
    return { after: Number(a), to };
  }).sort((x, y) => x.after - y.after);
}

function readRule(form) {
  const v = readForm(form);
  const arr = x => (x === undefined ? [] : [].concat(x));
  const type = v.ruleType;
  switch (type) {
    case 'fixedDates': {
      const ds = arr(v.fd_d), ms = arr(v.fd_m);
      const dates = ds.map((d, i) => ({ d: Number(d), m: Number(ms[i]) })).filter(x => x.d >= 1 && x.d <= 31 && x.m >= 1);
      return { type, dates, ...(v.r_within === 'on' ? { within: true } : {}) };
    }
    case 'dayOfNextMonth': return { type, day: Number(v.r_day), monthsAfter: Number(v.r_monthsAfter || 1) };
    case 'daysAfterPeriodEnd': return { type, days: Number(v.r_days) };
    case 'nthWorkingDay': return { type, n: Number(v.r_n), monthsAfter: Number(v.r_monthsAfter || 1) };
    case 'event': {
      const r = { type, days: Number(v.r_days || 0), eventName: v.r_eventName || 'Event' };
      if (v.r_est_d && v.r_est_m) r.estimate = { d: Number(v.r_est_d), m: Number(v.r_est_m) };
      return r;
    }
    case 'oneTime': return { type, date: v.r_date || '' };
    default: return { type };
  }
}

function readOb(form, base) {
  const v = readForm(form);
  return {
    ...(base || {}),
    name: v.name, regulator: v.regulator, category: v.category, lawRef: v.lawRef || '', link: v.link || '',
    frequency: v.frequency, basis: v.basis || 'FY', dueRule: readRule(form), holidayShift: v.holidayShift || 'earlier',
    importance: v.importance, penalty: v.penalty || '', ownerId: v.ownerId || null, reviewerId: v.reviewerId || null,
    templateId: v.templateId || null, reminders: parseDays(v.reminders), escalations: parseEsc(v.escalations),
    startFrom: v.startFrom || null, active: v.active === 'on', verified: v.verified === 'on',
  };
}

function validate(ob) {
  const err = [];
  if (!ob.name) err.push('Name is required');
  if (!ob.ownerId) err.push('Default owner is required');
  const r = ob.dueRule;
  if (ob.frequency === 'event' && r.type !== 'event') err.push('Event-based obligations need the rule "X days after an event date"');
  if (ob.frequency === 'one-time' && !['oneTime', 'event'].includes(r.type)) err.push('One-time obligations need the rule "One specific date" or an event rule');
  if (!['event', 'one-time'].includes(ob.frequency) && r.type === 'oneTime') err.push('Recurring obligations cannot use "One specific date"');
  if (r.type === 'fixedDates' && !r.dates.length) err.push('Add at least one due date');
  if (r.type === 'oneTime' && !isValidDate(r.date)) err.push('Enter the due date');
  if (r.type === 'dayOfNextMonth' && !(r.day >= 1 && r.day <= 31)) err.push('Day of month must be 1–31');
  if (r.type === 'nthWorkingDay' && !(r.n >= 1 && r.n <= 23)) err.push('Working day number must be 1–23');
  return err;
}

function previewDates(ob) {
  const s = db.settings();
  const cal = makeCalendar(s);
  const today = todayIST();
  try {
    if (ob.frequency === 'event') return { note: `Started manually. Due ${ob.dueRule.days ?? 0} days after each ${ob.dueRule.eventName || 'event'}.`, rows: [] };
    if (ob.frequency === 'one-time') {
      const d = ob.dueRule.type === 'oneTime' ? dueDateFor(ob, { start: today, end: today }, cal) : null;
      return { rows: d ? [{ label: 'One-time', date: d }] : [], note: d ? '' : 'Due date depends on the event date.' };
    }
    const ps = periodsFor(ob, addDays(today, -400), addDays(today, 900), s);
    const rows = [];
    for (const p of ps) {
      const d = dueDateFor(ob, p, cal);
      if (d && d >= today) rows.push({ label: p.label, date: d });
      if (rows.length >= 4) break;
    }
    return { rows };
  } catch (e) { return { rows: [], note: e.message }; }
}

function renderPreview(root, base) {
  const box = root.querySelector('[data-preview]');
  if (!box) return;
  let ob;
  try { ob = readOb(root.querySelector('form'), base); } catch (e) { box.innerHTML = `<span class="muted small">${esc(e.message)}</span>`; return; }
  const { rows, note } = previewDates(ob);
  box.innerHTML = String(html`
    <div class="small muted mb8">${describeRule(ob)}${ob.holidayShift !== 'none' ? ` · holidays/weekends move ${ob.holidayShift}` : ''}</div>
    ${rows.length ? html`<table class="table"><tbody>${rows.map(r => html`<tr><td>${r.label}</td><td class="right"><b>${fmt(r.date)}</b></td></tr>`)}</tbody></table>` : ''}
    ${note ? html`<p class="small muted">${note}</p>` : ''}
    ${!rows.length && !note ? html`<p class="small muted">No upcoming dates – check the rule.</p>` : ''}`);
}

export function editObligation(ob, { isNew = false, readOnly = false } = {}) {
  const s = db.settings();
  const o = ob || {
    name: '', regulator: s.regulators[0], category: s.categories[0], frequency: 'annual', basis: 'FY',
    dueRule: { type: 'fixedDates', dates: [{ d: 30, m: 9 }] }, holidayShift: 'earlier', importance: 'high',
    penalty: '', ownerId: '', reviewerId: '', templateId: '', active: true, verified: true, lawRef: '', link: '',
  };
  const tpls = db.all('templates').sort((a, b) => a.name.localeCompare(b.name));
  const dis = readOnly ? raw('disabled') : '';
  const body = html`<form class="form" data-ob>
    <fieldset ${dis} style="border:0;padding:0;margin:0;min-width:0"><div class="stack" style="gap:14px">
    ${o.verified === false && !isNew ? html`<div class="alert alert-warn">${icon('warning')}<div>Unverified – check the due date rule and penalty against the current regulation, then tick <b>Verified</b>.</div></div>` : ''}
    ${field({ name: 'name', label: 'Name', value: o.name, required: true, placeholder: 'e.g. ROC Annual Filing – AOC-4' })}
    <div class="fld-row">
      ${field({ name: 'regulator', label: 'Regulator / authority', type: 'select', options: options(s.regulators.includes(o.regulator) || !o.regulator ? s.regulators : [...s.regulators, o.regulator], o.regulator) })}
      ${field({ name: 'category', label: 'Category', type: 'select', options: options(s.categories.includes(o.category) || !o.category ? s.categories : [...s.categories, o.category], o.category) })}
    </div>
    <div class="fld-row">
      ${field({ name: 'lawRef', label: 'Law / section / circular reference', value: o.lawRef || '' })}
      ${field({ name: 'link', label: 'Link', type: 'url', value: o.link || '', placeholder: 'https://' })}
    </div>
    <fieldset><legend>Frequency & due date</legend><div class="stack" style="gap:12px">
      <div class="fld-row">
        ${field({ name: 'frequency', label: 'Frequency', type: 'select', options: options(FREQUENCIES.map(f => ({ value: f.key, label: f.label })), o.frequency) })}
        ${field({ name: 'basis', label: 'Year basis', type: 'select', options: options([{ value: 'FY', label: 'Financial year (Apr–Mar)' }, { value: 'CY', label: 'Calendar year' }], o.basis || 'FY') })}
        ${field({ name: 'ruleType', label: 'Due date rule', type: 'select', options: options(RULE_TYPES.map(r => ({ value: r.key, label: r.label })), o.dueRule?.type) })}
      </div>
      <div data-rule>${ruleFields(o.dueRule)}</div>
      <div class="fld-row">
        ${field({ name: 'holidayShift', label: 'If due date is a holiday / weekend', type: 'select', options: options([{ value: 'earlier', label: 'Move earlier' }, { value: 'later', label: 'Move later' }, { value: 'none', label: 'Keep as is' }], o.holidayShift || 'earlier') })}
        ${field({ name: 'startFrom', label: "Don't create cycles ending before", type: 'date', value: o.startFrom || '', help: 'Optional' })}
      </div>
      <div class="card" style="box-shadow:none"><div class="card-body"><h4 class="mb8">${icon('calendar-check')} Next due dates</h4><div data-preview></div></div></div>
    </div></fieldset>
    <div class="fld-row">
      ${field({ name: 'importance', label: 'Importance', type: 'select', options: options(s.importance.map(i => ({ value: i.key, label: i.label })), o.importance) })}
      ${field({ name: 'templateId', label: 'Process template', type: 'select', options: options(tpls.map(t => ({ value: t.id, label: t.name })), o.templateId, { blank: 'None – simple prepare & file' }) })}
    </div>
    ${field({ name: 'penalty', label: 'Penalty for non-compliance', type: 'textarea', rows: 2, value: o.penalty || '', placeholder: 'e.g. ₹100/day late fee – shown on every task' })}
    <div class="fld-row">
      ${field({ name: 'ownerId', label: 'Default owner', type: 'select', required: true, options: userOptions(o.ownerId, { filter: u => !(u.roles || []).every(r => r === 'viewer') }) })}
      ${field({ name: 'reviewerId', label: 'Default reviewer (checker)', type: 'select', options: userOptions(o.reviewerId, { blank: 'No reviewer', filter: u => (u.roles || []).some(r => ['reviewer', 'lead', 'admin'].includes(r)) }) })}
    </div>
    <fieldset><legend>Reminder overrides (optional)</legend><div class="fld-row">
      ${field({ name: 'reminders', label: 'Reminder days before due', value: (o.reminders || []).join(', '), placeholder: 'Blank = importance default', help: 'e.g. 15, 7, 3, 1, 0' })}
      ${field({ name: 'escalations', label: 'Escalation ladder', value: fmtEsc(o.escalations), placeholder: 'Blank = importance default', help: 'Days overdue:recipients, e.g. 1:owner+reviewer; 3:lead; 7:head' })}
    </div></fieldset>
    <div class="row" style="gap:24px">
      <label class="check"><input type="checkbox" name="active" ${o.active !== false ? raw('checked') : ''}> Active</label>
      <label class="check"><input type="checkbox" name="verified" ${o.verified !== false ? raw('checked') : ''}> Verified against current rules</label>
    </div>
    </div></fieldset>
  </form>`;

  const save = async () => {
    const form = document.querySelector('form[data-ob]');
    if (!form.reportValidity()) return false;
    let next;
    try { next = readOb(form, isNew ? null : o); } catch (e) { errorToast(e); return false; }
    const errs = validate(next);
    if (errs.length) { toast(errs.join('\n'), 'err'); return false; }
    if (isNew) { next.id = db.newId('ob_'); next.createdAt = new Date().toISOString(); }
    const before = isNew ? null : db.get('obligations', o.id);
    await db.put('obligations', next);
    if (isNew) await audit('created', 'obligation', next.id, `Created obligation "${next.name}"`);
    else {
      const keys = [...new Set([...Object.keys(before || {}), ...Object.keys(next)])].filter(k => !['updatedAt'].includes(k) && JSON.stringify(before?.[k] ?? null) !== JSON.stringify(next[k] ?? null));
      if (keys.length) await audit('edited', 'obligation', next.id, `Edited "${next.name}": ${keys.join(', ')}`, { before: Object.fromEntries(keys.map(k => [k, before?.[k] ?? null])), after: Object.fromEntries(keys.map(k => [k, next[k] ?? null])) });
    }
    toast(isNew ? 'Obligation created' : 'Obligation saved');
  };

  openModal({
    title: readOnly ? o.name : isNew ? 'New obligation' : `Edit – ${o.name}`, wide: true, body,
    actions: readOnly ? [{ label: 'Close', kind: 'ghost' }] : [{ label: 'Cancel', kind: 'ghost' }, { label: isNew ? 'Create obligation' : 'Save changes', kind: 'primary', onClick: save }],
    onMount(root) {
      const form = root.querySelector('form');
      const refresh = () => renderPreview(root, o);
      form.addEventListener('submit', e => e.preventDefault());
      form.addEventListener('change', e => {
        if (e.target.name === 'ruleType') {
          let cur = {};
          try { cur = readRule(form); } catch { /* ignore */ }
          const defaults = { fixedDates: { dates: [{ d: 30, m: 9 }] }, dayOfNextMonth: { day: 11, monthsAfter: 1 }, daysAfterPeriodEnd: { days: 30 }, nthWorkingDay: { n: 7, monthsAfter: 1 }, event: { days: 30, eventName: 'Event' }, oneTime: { date: '' } };
          const t = e.target.value;
          const r = { ...defaults[t], ...(o.dueRule?.type === t ? o.dueRule : {}), type: t };
          if (cur.days != null && ['daysAfterPeriodEnd', 'event'].includes(t) && Number.isFinite(cur.days)) r.days = cur.days;
          root.querySelector('[data-rule]').innerHTML = String(ruleFields(r));
        }
        refresh();
      });
      form.addEventListener('input', () => { clearTimeout(form._t); form._t = setTimeout(refresh, 200); });
      on(form, 'click', '[data-act=fd-add]', () => {
        const rowsBox = form.querySelector('[data-act=fd-add]').closest('div');
        rowsBox.insertAdjacentHTML('beforebegin', String(html`<div class="row fd-row">
          <input type="number" name="fd_d" min="1" max="31" value="" style="width:90px" placeholder="Day" aria-label="Day">
          <select name="fd_m" style="width:140px" aria-label="Month">${options(MONTHS, 4)}</select>
          <button type="button" class="icon-btn sm" data-act="fd-del" title="Remove">${icon('trash')}</button></div>`));
      });
      on(form, 'click', '[data-act=fd-del]', (e, b) => { if (form.querySelectorAll('.fd-row').length > 1) { b.closest('.fd-row').remove(); refresh(); } });
      refresh();
    },
  });
}

// ------------------------------------------------------------------ Excel export / import
function exportList(list, next) {
  const s = db.settings();
  const tplName = id => db.get('templates', id)?.name || '';
  exportExcel(`ComplianceDesk_obligations_${todayIST()}`, [{
    name: 'Obligations', rows: list.map(o => ({
      Name: o.name, Regulator: o.regulator, Category: o.category, Frequency: FREQ_LABEL[o.frequency] || o.frequency, Basis: o.basis || 'FY',
      'Due rule': describeRule(o), Importance: s.importance.find(i => i.key === o.importance)?.label || o.importance,
      Penalty: o.penalty || '', Owner: userName(o.ownerId), Reviewer: o.reviewerId ? userName(o.reviewerId) : '',
      Template: tplName(o.templateId), 'Law reference': o.lawRef || '', Link: o.link || '',
      'Next due': next[o.id] ? fmt(next[o.id]) : '', Active: o.active !== false ? 'Yes' : 'No', Verified: o.verified === false ? 'No' : 'Yes',
    })),
  }]);
}

const IMPORT_COLS = ['Name', 'Regulator', 'Category', 'Frequency', 'Rule Type', 'Rule Dates', 'Rule Day', 'Rule Days', 'Months After', 'Event Name', 'One-time Date', 'Importance', 'Penalty', 'Owner Email', 'Reviewer Email', 'Template Name', 'Law Reference', 'Link', 'Basis'];

function downloadTemplate() {
  const s = db.settings();
  const users = db.all('users');
  const owner = users.find(u => u.roles?.includes('member'))?.email || 'owner@example.com';
  const rev = users.find(u => u.roles?.includes('reviewer'))?.email || '';
  const blank = Object.fromEntries(IMPORT_COLS.map(c => [c, '']));
  exportExcel('ComplianceDesk_obligation_import_template', [
    {
      name: 'Obligations', rows: [
        { ...blank, Name: 'TDS return (24Q/26Q)', Regulator: s.regulators.find(r => /income/i.test(r)) || s.regulators[0], Category: s.categories[0], Frequency: 'Quarterly', 'Rule Type': 'fixedDates', 'Rule Dates': '31-07; 31-10; 31-01; 31-05', Importance: 'High', Penalty: '₹200/day late fee', 'Owner Email': owner, 'Reviewer Email': rev, 'Template Name': '', 'Law Reference': 's.200(3)', Basis: 'FY' },
        { ...blank, Name: 'GSTR-3B', Regulator: s.regulators.find(r => /gst/i.test(r)) || s.regulators[0], Category: s.categories[0], Frequency: 'Monthly', 'Rule Type': 'dayOfNextMonth', 'Rule Day': 20, 'Months After': 1, Importance: 'Critical', Penalty: 'Late fee + interest', 'Owner Email': owner, 'Reviewer Email': rev, Basis: 'FY' },
      ],
    },
    {
      name: 'Help', rows: [
        { Column: 'Frequency', Values: 'Annual, Half-yearly, Quarterly, Monthly, One-time, Event-based' },
        { Column: 'Rule Type', Values: 'fixedDates (Rule Dates), dayOfNextMonth (Rule Day + Months After), daysAfterPeriodEnd (Rule Days), nthWorkingDay (Rule Day = N + Months After), event (Rule Days + Event Name), oneTime (One-time Date)' },
        { Column: 'Rule Dates', Values: 'DD-MM separated by semicolons, e.g. 30-04; 31-10' },
        { Column: 'Regulator', Values: s.regulators.join(', ') },
        { Column: 'Category', Values: s.categories.join(', ') },
        { Column: 'Importance', Values: s.importance.map(i => i.label).join(', ') },
        { Column: 'Owner / Reviewer Email', Values: 'Must match an existing user in Admin → Users' },
        { Column: 'Template Name', Values: `Optional. Existing: ${db.all('templates').map(t => t.name).join(' | ')}` },
        { Column: 'Basis', Values: 'FY (April–March, default) or CY' },
      ],
    },
  ]);
}

function parseRow(row, i, s, existingNames) {
  const g = k => String(row[k] ?? '').trim();
  const errors = [];
  const users = db.all('users');
  const byEmail = e => users.find(u => (u.email || '').toLowerCase() === e.toLowerCase());
  const freqMap = { annual: 'annual', yearly: 'annual', 'half-yearly': 'half-yearly', halfyearly: 'half-yearly', 'half yearly': 'half-yearly', quarterly: 'quarterly', monthly: 'monthly', 'one-time': 'one-time', onetime: 'one-time', 'one time': 'one-time', 'event-based': 'event', event: 'event', 'event based': 'event' };
  const name = g('Name');
  if (!name) errors.push('Name missing');
  else if (existingNames.has(name.toLowerCase())) errors.push('An obligation with this name already exists');
  const frequency = freqMap[g('Frequency').toLowerCase()];
  if (!frequency) errors.push(`Unknown frequency "${g('Frequency')}"`);
  const regulator = s.regulators.find(r => r.toLowerCase() === g('Regulator').toLowerCase());
  if (!regulator) errors.push(`Unknown regulator "${g('Regulator')}" (add it in Admin first)`);
  const category = s.categories.find(r => r.toLowerCase() === g('Category').toLowerCase()) || (g('Category') ? null : s.categories[0]);
  if (!category) errors.push(`Unknown category "${g('Category')}"`);
  const impTxt = g('Importance').toLowerCase();
  const importance = impTxt ? s.importance.find(x => x.key === impTxt || x.label.toLowerCase() === impTxt)?.key : 'medium';
  if (!importance) errors.push(`Unknown importance "${g('Importance')}"`);
  const owner = g('Owner Email') ? byEmail(g('Owner Email')) : null;
  if (!owner) errors.push(g('Owner Email') ? `No user with email ${g('Owner Email')}` : 'Owner email missing');
  let reviewer = null;
  if (g('Reviewer Email')) { reviewer = byEmail(g('Reviewer Email')); if (!reviewer) errors.push(`No user with email ${g('Reviewer Email')}`); }
  let templateId = null;
  if (g('Template Name')) { templateId = db.all('templates').find(t => t.name.toLowerCase() === g('Template Name').toLowerCase())?.id; if (!templateId) errors.push(`No template named "${g('Template Name')}"`); }
  const typeTxt = g('Rule Type');
  const type = RULE_TYPES.find(r => r.key.toLowerCase() === typeTxt.toLowerCase())?.key;
  let dueRule = null;
  if (!type) errors.push(`Unknown rule type "${typeTxt}"`);
  else {
    const n = k => Number(g(k));
    switch (type) {
      case 'fixedDates': {
        const dates = g('Rule Dates').split(/[;,]/).map(x => x.trim()).filter(Boolean).map(x => { const [d, m] = x.split(/[-/.]/).map(Number); return { d, m }; });
        if (!dates.length || dates.some(x => !(x.d >= 1 && x.d <= 31 && x.m >= 1 && x.m <= 12))) errors.push('Rule Dates must be DD-MM; DD-MM');
        dueRule = { type, dates }; break;
      }
      case 'dayOfNextMonth': if (!(n('Rule Day') >= 1 && n('Rule Day') <= 31)) errors.push('Rule Day must be 1–31'); dueRule = { type, day: n('Rule Day'), monthsAfter: n('Months After') || 1 }; break;
      case 'daysAfterPeriodEnd': if (!Number.isFinite(n('Rule Days')) || g('Rule Days') === '') errors.push('Rule Days missing'); dueRule = { type, days: n('Rule Days') }; break;
      case 'nthWorkingDay': if (!(n('Rule Day') >= 1)) errors.push('Rule Day (N) missing'); dueRule = { type, n: n('Rule Day'), monthsAfter: n('Months After') || 1 }; break;
      case 'event': if (g('Rule Days') === '') errors.push('Rule Days missing'); dueRule = { type, days: n('Rule Days'), eventName: g('Event Name') || 'Event' }; break;
      case 'oneTime': if (!isValidDate(g('One-time Date'))) errors.push('One-time Date must be YYYY-MM-DD'); dueRule = { type, date: g('One-time Date') }; break;
    }
  }
  const ob = {
    name, regulator, category, frequency, basis: g('Basis').toUpperCase() === 'CY' ? 'CY' : 'FY', dueRule, holidayShift: 'earlier',
    importance, penalty: g('Penalty'), ownerId: owner?.id || null, reviewerId: reviewer?.id || null, templateId,
    lawRef: g('Law Reference'), link: g('Link'), active: true, verified: true, reminders: null, escalations: null,
  };
  if (!errors.length) errors.push(...validate(ob));
  return { row: i + 2, ob, errors };
}

function importPreview(rows) {
  const s = db.settings();
  if (!rows.length) { toast('The file has no rows', 'err'); return; }
  const names = new Set(db.all('obligations').map(o => o.name.toLowerCase()));
  const parsed = rows.map((r, i) => {
    const p = parseRow(r, i, s, names);
    if (p.ob.name) names.add(p.ob.name.toLowerCase());
    return p;
  });
  const ok = parsed.filter(p => !p.errors.length);
  openModal({
    title: `Import obligations – ${ok.length} of ${parsed.length} rows valid`, wide: true,
    body: html`<div class="table-wrap"><table class="table"><thead><tr><th>Row</th><th>Name</th><th>Frequency</th><th>Due rule</th><th>Owner</th><th>Status</th></tr></thead>
      <tbody>${parsed.map(p => html`<tr>
        <td>${p.row}</td><td>${p.ob.name || '—'}</td><td>${FREQ_LABEL[p.ob.frequency] || '—'}</td>
        <td class="small">${p.ob.dueRule ? describeRule(p.ob) : '—'}</td><td>${p.ob.ownerId ? userName(p.ob.ownerId) : '—'}</td>
        <td>${p.errors.length ? html`<span class="badge tone-red">Error</span><span class="sub small" style="color:var(--err)">${p.errors.join('; ')}</span>` : html`<span class="badge tone-green">OK</span>`}</td>
      </tr>`)}</tbody></table></div>
      ${parsed.length > ok.length ? html`<p class="small muted mt16">Rows with errors are skipped. Fix them in the file and import again.</p>` : ''}`,
    actions: [{ label: 'Cancel', kind: 'ghost' }, ...(ok.length ? [{
      label: `Import ${ok.length} obligation${ok.length > 1 ? 's' : ''}`, kind: 'primary', onClick: async () => {
        const docs = ok.map(p => ({ ...p.ob, id: db.newId('ob_'), createdAt: new Date().toISOString() }));
        await db.batch(docs.map(doc => ({ col: 'obligations', doc })));
        await audit('imported', 'obligation', '-', `Imported ${docs.length} obligation(s) from Excel: ${docs.map(d => d.name).join('; ')}`);
        toast(`${docs.length} obligation(s) imported`);
      },
    }] : [])],
  });
}
