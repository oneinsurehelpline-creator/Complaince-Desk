// Recurrence & due-date engine, instance/task generation and task-date recalculation.
// Pure functions only (no I/O) so the browser and Cloud Functions run identical logic.

import {
  addDays, addMonths, diffDays, fyLabel, fyStartYear, makeCalendar, monthName, nthWorkingDay,
  parse, shiftToWorkingDay, ymd, minDate, maxDate,
} from './dates.js';
import { FREQUENCIES, isClosed } from './defaults.js';

const FREQ = Object.fromEntries(FREQUENCIES.map(f => [f.key, f]));

// ---------------------------------------------------------------- periods
/** Periods (cycles) of an obligation whose END falls within [fromEnd, toEnd]. */
export function periodsFor(ob, fromEnd, toEnd, settings) {
  const f = FREQ[ob.frequency];
  if (!f || !f.months) return [];
  const startMonth = ob.basis === 'CY' ? 1 : (settings.fyStartMonth || 4);
  const prefix = ob.basis === 'CY' ? 'CY' : 'FY';
  const p0 = parse(fromEnd);
  let cur = { y: (p0.m >= startMonth ? p0.y : p0.y - 1) - 1, m: startMonth };
  const out = [];
  for (let i = 0; i < 400; i++) {
    const start = ymd(cur.y, cur.m, 1);
    const nx = addMonths(cur.y, cur.m, f.months);
    const end = addDays(ymd(nx.y, nx.m, 1), -1);
    if (end > toEnd) break;
    if (end >= fromEnd) out.push(describePeriod(ob.frequency, start, end, startMonth, prefix));
    cur = nx;
  }
  return out;
}

export function describePeriod(freq, start, end, startMonth = 4, prefix = 'FY') {
  const fy = fyStartYear(start, startMonth);
  const fyl = prefix === 'CY' ? `CY${fy}` : fyLabel(fy, startMonth);
  const ps = parse(start);
  const idx = ((ps.y - fy) * 12 + ps.m - startMonth);
  switch (freq) {
    case 'annual': return { key: `${prefix}${fy}`, label: fyl, start, end };
    case 'half-yearly': { const h = Math.floor(idx / 6) + 1; return { key: `${prefix}${fy}-H${h}`, label: `H${h} ${fyl}`, start, end }; }
    case 'quarterly': { const q = Math.floor(idx / 3) + 1; return { key: `${prefix}${fy}-Q${q}`, label: `Q${q} ${fyl}`, start, end }; }
    case 'monthly': return { key: `M${ps.y}-${String(ps.m).padStart(2, '0')}`, label: `${monthName(ps.m)} ${ps.y}`, start, end };
    default: return { key: 'ONCE', label: 'One-time', start, end };
  }
}

// ---------------------------------------------------------------- due dates
/** First of the listed {m,d} dates that is on/after `base`. */
function firstListedDate(dates, base) {
  const by = parse(base).y;
  const c = [];
  for (const y of [by, by + 1, by + 2]) for (const x of dates || []) c.push(ymd(y, Number(x.m), Number(x.d)));
  return c.filter(d => d >= base).sort()[0] || null;
}

/** Planned event date for an event-anchored periodic obligation (e.g. AGM estimate = 30 Sep). */
export function plannedEventDate(ob, period) {
  const r = ob.dueRule || {};
  if (r.type !== 'event' || !period || !r.estimate) return null;
  return firstListedDate([r.estimate], addDays(period.end, 1));
}

/** Statutory due date for one cycle. eventDate is required for 'event' rules. */
export function dueDateFor(ob, period, cal, eventDate = null) {
  const r = ob.dueRule || {};
  let d = null, shift = true;
  switch (r.type) {
    case 'fixedDates':
      d = firstListedDate(r.dates, r.within ? period.start : addDays(period.end, 1)); break;
    case 'dayOfNextMonth': {
      const p = parse(period.end); const n = addMonths(p.y, p.m, Number(r.monthsAfter ?? 1));
      d = ymd(n.y, n.m, Number(r.day || 1)); break;
    }
    case 'daysAfterPeriodEnd': d = addDays(period.end, Number(r.days || 0)); break;
    case 'nthWorkingDay': {
      const p = parse(period.end); const n = addMonths(p.y, p.m, Number(r.monthsAfter ?? 1));
      d = nthWorkingDay(n.y, n.m, Number(r.n || 1), cal); shift = false; break;
    }
    case 'event': {
      const ev = eventDate || plannedEventDate(ob, period);
      d = ev ? addDays(ev, Number(r.days || 0)) : null; break;
    }
    case 'oneTime': d = r.date || null; break;
    default: d = null;
  }
  return shift ? shiftToWorkingDay(d, cal, ob.holidayShift || 'earlier') : d;
}

/** Plain-English description of the due date rule. */
export function describeRule(ob) {
  const r = ob.dueRule || {};
  const md = x => `${x.d} ${monthName(Number(x.m))}`;
  switch (r.type) {
    case 'fixedDates': return `${(r.dates || []).map(md).join(' / ')}${r.within ? ' (within period)' : ''}`;
    case 'dayOfNextMonth': return `${ordinal(r.day)} of ${Number(r.monthsAfter ?? 1) === 1 ? 'next month' : `month +${r.monthsAfter}`}`;
    case 'daysAfterPeriodEnd': return `${r.days} days after period end`;
    case 'nthWorkingDay': return `${ordinal(r.n)} working day of next month`;
    case 'event': return `${r.days} days after ${r.eventName || 'event'}${r.estimate ? ` (planned ~${md(r.estimate)})` : ''}`;
    case 'oneTime': return `On ${r.date}`;
    default: return '—';
  }
}
export function ordinal(n) { n = Number(n); const s = ['th', 'st', 'nd', 'rd'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); }

// ---------------------------------------------------------------- tasks
export function anchorDate(instance) { return instance.eventDate || instance.dueDate; }

/** On leave on date d? Route to backup if so. */
export function resolveAssignee(userId, date, users) {
  const u = users.find(x => x.id === userId);
  if (!u || !u.backupId || !date) return userId;
  const onLeave = (u.leave || []).some(l => l.from <= date && date <= l.to);
  return onLeave ? u.backupId : userId;
}

/**
 * Recalculate due dates of open tasks in an instance.
 * Task anchor: 'T' (instance anchor date) or another task id (that task's completion date,
 * or its planned date until it is completed). Manually-set deadlines are kept.
 */
export function computeTaskDates(tasks, instance, cal) {
  const byId = Object.fromEntries(tasks.map(t => [t.id, t]));
  const memo = {};
  const T = anchorDate(instance);
  const resolve = (t, depth = 0) => {
    if (memo[t.id]) return memo[t.id];
    if (depth > 50) return T;
    let d;
    if (t.manualDue || (isClosed(t) && t.dueDate)) d = t.dueDate;
    else {
      let base = T;
      if (t.anchor && t.anchor !== 'T' && byId[t.anchor]) {
        const ref = byId[t.anchor];
        base = ref.status === 'done' && ref.completedAt ? ref.completedAt.slice(0, 10) : resolve(ref, depth + 1);
      }
      const off = Number(t.offset || 0);
      d = off === 0 ? base : shiftToWorkingDay(addDays(base, off), cal, 'earlier');
    }
    return (memo[t.id] = d);
  };
  tasks.forEach(t => resolve(t));
  return memo;
}

function defaultTemplateTasks(ob) {
  return [{
    stageName: 'Filing', tasks: [
      { id: 'prep', name: `Prepare ${ob.name}`, anchor: 'T', offset: -5, owner: { type: 'obligationOwner' }, reviewer: { type: 'none' }, checklist: [], requiredDocs: [], requiredFields: [] },
      { id: 'file', name: `File / complete ${ob.name} and capture acknowledgement`, anchor: 'T', offset: 0, deps: ['prep'], owner: { type: 'obligationOwner' }, reviewer: { type: 'obligationReviewer' }, checklist: [], requiredDocs: ['Acknowledgement / proof'], requiredFields: ['ackNo', 'filingDate'] },
    ],
  }];
}

/**
 * Build an instance + its tasks for one cycle (not saved). period may be null for one-time/event.
 * opts: { eventDate, label, key, today }
 */
export function buildInstance(ob, tpl, period, settings, users, opts = {}) {
  const cal = makeCalendar(settings);
  const r = ob.dueRule || {};
  const planned = r.type === 'event' ? (opts.eventDate || plannedEventDate(ob, period)) : null;
  const due = dueDateFor(ob, period || { start: opts.today, end: opts.today }, cal, planned);
  const key = opts.key || `${ob.id}_${period ? period.key : 'ONCE'}`;
  const instance = {
    id: key, key,
    obligationId: ob.id, obligationName: ob.name, regulator: ob.regulator, importance: ob.importance,
    templateId: tpl?.id || null, templateVersion: tpl?.version || null,
    periodKey: period?.key || opts.periodKey || 'ONCE', periodLabel: opts.label || period?.label || 'One-time',
    periodStart: period?.start || null, periodEnd: period?.end || null,
    dueDate: due, originalDueDate: due,
    eventDate: planned, eventConfirmed: !!opts.eventDate, eventName: r.eventName || null,
    extensions: [], status: 'open', completedAt: null, onTime: null,
    createdAt: new Date().toISOString(),
  };
  const stages = tpl?.stages?.length ? tpl.stages.map(s => ({ stageName: s.name, tasks: s.tasks })) : defaultTemplateTasks(ob);
  const tid = x => `${key}__${x}`;
  const tasks = [];
  let order = 0;
  stages.forEach((s, si) => s.tasks.forEach(tt => {
    const ownerId = tt.owner?.type === 'user' && tt.owner.id ? tt.owner.id : ob.ownerId;
    const reviewerId = tt.reviewer?.type === 'user' ? tt.reviewer.id : tt.reviewer?.type === 'none' ? null : (ob.reviewerId || null);
    tasks.push({
      id: tid(tt.id), instanceId: key, obligationId: ob.id, tplTaskId: tt.id,
      stageName: s.stageName, stageIndex: si, order: order++,
      name: tt.name, description: tt.description || '',
      ownerId, reviewerId,
      anchor: tt.anchor && tt.anchor !== 'T' ? tid(tt.anchor) : 'T', offset: Number(tt.offset || 0),
      deps: (tt.deps || []).map(tid),
      importance: tt.importance || ob.importance || 'medium',
      checklist: (tt.checklist || []).map(c => ({ text: c.text, mandatory: c.mandatory !== false, done: false })),
      requiredDocs: (tt.requiredDocs || []).map(n => ({ name: n })),
      requiredFields: [...(tt.requiredFields || [])],
      fields: {},
      reminders: tt.reminders?.length ? tt.reminders : null,
      notify: tt.notify ? JSON.parse(JSON.stringify(tt.notify)) : null,
      effort: tt.effort || null,
      status: 'not_started', dueDate: null, manualDue: false,
      createdAt: new Date().toISOString(),
    });
  }));
  const dates = computeTaskDates(tasks, instance, cal);
  tasks.forEach(t => {
    t.dueDate = dates[t.id];
    t.ownerId = resolveAssignee(t.ownerId, t.dueDate, users);
  });
  return { instance, tasks };
}

/** Which new cycles should exist by `today`? Returns [{instance, tasks}] not yet in `existing`. */
export function generateDue({ obligations, templates, instances, settings, users }, today, opts = {}) {
  const ahead = Number(settings.generateAheadDays ?? 60);
  const backfillFrom = opts.backfillFrom || addDays(today, -7); // don't create cycles long past unless asked
  const have = new Set(instances.map(i => i.key || i.id));
  const out = [];
  for (const ob of obligations) {
    if (!ob.active || ob.frequency === 'event') continue;
    const tpl = templates.find(t => t.id === ob.templateId);
    let candidates = [];
    if (ob.frequency === 'one-time') candidates = [null];
    else candidates = periodsFor(ob, addDays(backfillFrom, -800), addDays(today, ahead + 400), settings);
    for (const p of candidates) {
      const key = `${ob.id}_${p ? p.key : 'ONCE'}`;
      if (have.has(key)) continue;
      if (ob.startFrom && p && p.end < ob.startFrom) continue;
      const built = buildInstance(ob, tpl, p, settings, users, { today });
      const due = built.instance.dueDate;
      if (!due || due < backfillFrom) continue;
      const first = minDate(...built.tasks.map(t => t.dueDate)) || due;
      if (diffDays(first, today) > ahead) continue;
      have.add(key);
      out.push(built);
    }
  }
  return out;
}

/** Recalculate open-task dates after an anchor change. Returns [{id, dueDate}] that changed. */
export function recalcInstance(instance, tasks, settings) {
  const cal = makeCalendar(settings);
  const dates = computeTaskDates(tasks, instance, cal);
  return tasks.filter(t => !isClosed(t) && !t.manualDue && dates[t.id] && dates[t.id] !== t.dueDate)
    .map(t => ({ id: t.id, dueDate: dates[t.id] }));
}

/** Instance completion status given its tasks. */
export function instanceCompletion(instance, tasks) {
  const allClosed = tasks.length > 0 && tasks.every(isClosed);
  if (!allClosed) return { status: 'open', completedAt: null, onTime: null };
  const completedAt = maxDate(...tasks.map(t => (t.submittedAt || t.completedAt || '').slice(0, 10)).filter(Boolean)) || null;
  return { status: 'completed', completedAt, onTime: completedAt ? completedAt <= instance.dueDate : true };
}

/** Is a task free to start? (all finish-to-start dependencies closed) */
export function depsMet(task, allTasks) {
  return (task.deps || []).every(id => { const d = allTasks.find(x => x.id === id); return !d || isClosed(d); });
}

// ---------------------------------------------------------------- metrics
/** Compliance score: on-time / total for cycles due in [from, to] (and already due by today). */
export function complianceScore(instances, from, to, today) {
  const due = instances.filter(i => i.dueDate >= from && i.dueDate <= to && i.dueDate <= today);
  if (!due.length) return { pct: null, onTime: 0, total: 0 };
  const onTime = due.filter(i => i.status === 'completed' && i.onTime).length;
  return { pct: Math.round((onTime / due.length) * 100), onTime, total: due.length };
}
