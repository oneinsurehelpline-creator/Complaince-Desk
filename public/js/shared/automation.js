// The daily scheduler job: generate cycles, send reminders/escalations, digests and weekly summary.
// Pure: takes a snapshot of data + today, returns what to write/send. Runs in Cloud Functions
// (production) and from Admin → Scheduler (demo mode / manual run).

import { addDays, diffDays, dow, fmt, relDays } from './dates.js';
import { isClosed } from './defaults.js';
import { generateDue, complianceScore } from './engine.js';
import { fyStartYear } from './dates.js';

export function renderTemplate(str, vars) {
  return String(str || '').replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k) => (vars[k] ?? ''));
}

export function effectiveRules(task, ob, settings) {
  const imp = (settings.importance || []).find(i => i.key === (task.importance || ob?.importance));
  return {
    reminders: task.reminders?.length ? task.reminders : ob?.reminders?.length ? ob.reminders : imp?.reminders || settings.defaultReminders || [],
    escalations: task.escalations?.length ? task.escalations : ob?.escalations?.length ? ob.escalations : imp?.escalations || settings.defaultEscalations || [],
    allowSnooze: imp ? imp.allowSnooze !== false : true,
  };
}

export function resolveRecipients(kinds, task, users, settings) {
  const ids = new Set();
  for (const k of kinds) {
    if (k === 'owner' && task.ownerId) ids.add(task.ownerId);
    else if (k === 'reviewer' && task.reviewerId) ids.add(task.reviewerId);
    else if (k === 'lead') users.filter(u => u.active !== false && u.roles?.includes('lead')).forEach(u => ids.add(u.id));
    else if (k === 'admin') users.filter(u => u.active !== false && u.roles?.includes('admin')).forEach(u => ids.add(u.id));
    else if (k === 'head') (settings.headUserIds || []).forEach(id => ids.add(id));
  }
  return [...ids];
}

// ------------------------------------------------------------------ per-step notification rules
// A template step may carry `notify`: { events: { ready:[kinds], submitted:[…], … }, watchers:[userIds],
// email:bool, push:bool }. When absent, the defaults below apply.
export const STEP_EVENTS = [
  { key: 'ready', label: 'Step is ready to start', tpl: 'assigned', def: ['owner'] },
  { key: 'submitted', label: 'Submitted for review', tpl: 'review', def: ['reviewer'] },
  { key: 'rejected', label: 'Sent back by reviewer', tpl: 'rejected', def: ['owner'] },
  { key: 'done', label: 'Step completed', tpl: 'completed', def: ['owner'] },
  { key: 'reminder', label: 'Reminders before due', tpl: 'reminder', def: ['owner'] },
  { key: 'overdue', label: 'Overdue (on top of the escalation ladder)', tpl: 'escalation', def: [] },
];
export const STEP_RECIPIENTS = [
  { key: 'owner', label: 'Step owner' },
  { key: 'reviewer', label: 'Reviewer' },
  { key: 'obligationOwner', label: 'Obligation owner' },
  { key: 'nextOwners', label: 'Next step owner(s)' },
  { key: 'lead', label: 'Team Leads' },
  { key: 'watchers', label: 'Watchers' },
];
export function stepEventKinds(task, event) {
  const set = task?.notify?.events?.[event];
  return Array.isArray(set) ? set : (STEP_EVENTS.find(e => e.key === event)?.def || []);
}

/** User ids to notify for a step event. ctx: { users, obligations, tasks } */
export function stepRecipients(task, event, ctx) {
  const ids = new Set();
  const ob = (ctx.obligations || []).find(o => o.id === task.obligationId);
  for (const k of stepEventKinds(task, event)) {
    if (k === 'owner' && task.ownerId) ids.add(task.ownerId);
    else if (k === 'reviewer' && task.reviewerId) ids.add(task.reviewerId);
    else if (k === 'obligationOwner' && ob?.ownerId) ids.add(ob.ownerId);
    else if (k === 'nextOwners') (ctx.tasks || []).filter(x => x.instanceId === task.instanceId && (x.deps || []).includes(task.id)).forEach(x => x.ownerId && ids.add(x.ownerId));
    else if (k === 'lead') (ctx.users || []).filter(u => u.active !== false && u.roles?.includes('lead')).forEach(u => ids.add(u.id));
    else if (k === 'watchers') (task.notify?.watchers || []).forEach(id => ids.add(id));
  }
  return [...ids];
}

/** Which extra channels a user gets for this step (the in-app bell always records it). */
export function stepChannels(task, user, settings) {
  const ch = settings.channels || {};
  return {
    email: ch.email !== false && task?.notify?.email !== false && !!user?.email && user.notifyEmail !== false,
    push: ch.push !== false && task?.notify?.push !== false && user?.notifyPush !== false,
  };
}

export function taskVars(task, ctx, extra = {}) {
  const { users, obligations, instances, settings, today } = ctx;
  const ob = obligations.find(o => o.id === task.obligationId);
  const inst = instances.find(i => i.id === task.instanceId);
  const name = id => users.find(u => u.id === id)?.name || '—';
  return {
    task: task.name, obligation: ob?.name || inst?.obligationName || '', period: inst?.periodLabel || '',
    due_date: fmt(task.dueDate), rel: relDays(task.dueDate, today), penalty: ob?.penalty || 'Not specified',
    owner: name(task.ownerId), reviewer: name(task.reviewerId), regulator: ob?.regulator || '',
    days_overdue: Math.max(0, diffDays(today, task.dueDate)),
    link: `${settings.appUrl || ''}/#/task/${encodeURIComponent(task.id)}`,
    ...extra,
  };
}

/**
 * @param data { settings, users, obligations, templates, instances, tasks, reminderLog }
 * @returns { newInstances, newTasks, notifications, emails, logs }
 */
export function runAutomation(data, today, opts = {}) {
  const { settings, users } = data;
  const out = { newInstances: [], newTasks: [], notifications: [], emails: [], logs: [] };
  const sent = new Set((data.reminderLog || []).map(l => l.key));
  const at = new Date().toISOString();
  const userById = Object.fromEntries(users.map(u => [u.id, u]));
  const tplMail = settings.emailTemplates || {};

  // 1. Generate upcoming cycles
  const gen = opts.skipGenerate ? [] : generateDue(data, today);
  for (const g of gen) {
    out.newInstances.push(g.instance); out.newTasks.push(...g.tasks);
    const owners = [...new Set(g.tasks.map(t => t.ownerId).filter(Boolean))];
    owners.forEach(uid => out.notifications.push({
      userId: uid, kind: 'new_cycle', title: `New cycle: ${g.instance.obligationName} – ${g.instance.periodLabel}`,
      body: `${g.tasks.filter(t => t.ownerId === uid).length} task(s) assigned to you. Statutory due ${fmt(g.instance.dueDate)}.`,
      link: `#/instance/${encodeURIComponent(g.instance.id)}`, at, read: false, push: settings.channels?.push !== false,
    }));
  }

  const instances = [...data.instances, ...out.newInstances];
  const tasks = [...data.tasks, ...out.newTasks];
  const openInst = new Set(instances.filter(i => i.status !== 'completed').map(i => i.id));
  const ctx = { ...data, instances, tasks, today };

  const deliver = (userIds, kind, task, tplKey, extraVars, key) => {
    for (const uid of userIds) {
      const u = userById[uid];
      if (!u || u.active === false) continue;
      const vars = taskVars(task, ctx, { name: u.name, ...extraVars });
      const t = tplMail[tplKey] || { subject: '{{task}}', body: '' };
      const subject = renderTemplate(t.subject, vars);
      const text = renderTemplate(t.body, vars);
      const ch = stepChannels(task, u, settings);
      if (settings.channels?.inapp !== false || ch.push) {
        out.notifications.push({ userId: uid, kind, title: subject, body: vars.rel || '', link: `#/task/${encodeURIComponent(task.id)}`, taskId: task.id, at, read: false, push: ch.push, ...(settings.channels?.inapp === false ? { hidden: true } : {}) });
        out.logs.push({ key: `${key}|${uid}|inapp`, taskId: task.id, userId: uid, channel: ch.push ? 'in-app+push' : 'in-app', kind, at });
      }
      if (ch.email) {
        out.emails.push({ to: u.email, toUserId: uid, subject, text, kind, taskId: task.id, at });
        out.logs.push({ key: `${key}|${uid}|email`, taskId: task.id, userId: uid, channel: 'email', kind, at });
      }
    }
    out.logs.push({ key, taskId: task.id, kind, at, marker: true });
    sent.add(key);
  };

  // 2. Reminders & escalations
  for (const task of tasks) {
    if (isClosed(task) || task.status === 'na_pending' || !task.dueDate || !openInst.has(task.instanceId)) continue;
    const ob = data.obligations.find(o => o.id === task.obligationId);
    const rules = effectiveRules(task, ob, settings);
    const n = diffDays(task.dueDate, today);

    // Waiting for review: nudge the reviewer on day 0, 2, 4 after submission
    if (task.status === 'submitted' && task.reviewerId && task.submittedAt) {
      const waited = diffDays(today, task.submittedAt.slice(0, 10));
      const key = `${task.id}|review|${waited}|${task.submittedAt}`;
      if ([2, 4, 7].includes(waited) && !sent.has(key)) deliver([task.reviewerId], 'review', task, 'review', {}, key);
    }

    if (n >= 0) {
      const snoozed = rules.allowSnooze && task.snoozedUntil && task.snoozedUntil >= today;
      const key = `${task.id}|rem|${n}|${task.dueDate}`;
      if (rules.reminders.map(Number).includes(n) && !snoozed && !sent.has(key) && task.status !== 'submitted') {
        deliver(stepRecipients(task, 'reminder', { users, obligations: data.obligations, tasks }), 'reminder', task, 'reminder', {}, key);
      }
    } else {
      const over = -n;
      const pending = rules.escalations.filter(s => Number(s.after) <= over && !sent.has(`${task.id}|esc|${s.after}|${task.dueDate}`));
      if (pending.length) {
        const kinds = [...new Set(pending.flatMap(s => s.to))];
        const top = pending.reduce((a, b) => (Number(b.after) > Number(a.after) ? b : a));
        const recips = [...new Set([...resolveRecipients(kinds, task, users, settings), ...stepRecipients(task, 'overdue', { users, obligations: data.obligations, tasks })])];
        deliver(recips, 'escalation', task, 'escalation', {}, `${task.id}|esc|${top.after}|${task.dueDate}`);
        pending.forEach(s => { const k = `${task.id}|esc|${s.after}|${task.dueDate}`; if (!sent.has(k)) { out.logs.push({ key: k, taskId: task.id, kind: 'escalation', at, marker: true }); sent.add(k); } });
      }
    }
  }

  // 3. Daily digest
  const line = t => `• ${t.name} – ${(instances.find(i => i.id === t.instanceId) || {}).obligationName || ''} – ${fmt(t.dueDate)} (${relDays(t.dueDate, today)})`;
  if (settings.digest?.enabled !== false && !opts.skipDigest) {
    for (const u of users) {
      if (u.active === false) continue;
      const key = `digest|${u.id}|${today}`;
      if (sent.has(key)) continue;
      const mine = tasks.filter(t => !isClosed(t) && openInst.has(t.instanceId) && t.dueDate &&
        ((t.ownerId === u.id && t.status !== 'submitted') || (t.reviewerId === u.id && t.status === 'submitted')));
      const overdue = mine.filter(t => t.dueDate < today);
      const dueToday = mine.filter(t => t.dueDate === today);
      const week = mine.filter(t => t.dueDate > today && t.dueDate <= addDays(today, 7));
      if (!overdue.length && !dueToday.length && !week.length) continue;
      const vars = {
        name: u.name, date: fmt(today), overdue_count: overdue.length, today_count: dueToday.length, week_count: week.length,
        list: [...overdue, ...dueToday, ...week].map(line).join('\n'), link: `${settings.appUrl || ''}/#/my`,
      };
      const t = tplMail.digest;
      if (u.email && settings.channels?.email !== false && u.notifyEmail !== false) {
        out.emails.push({ to: u.email, toUserId: u.id, subject: renderTemplate(t.subject, vars), text: renderTemplate(t.body, vars), kind: 'digest', at });
      }
      out.logs.push({ key, userId: u.id, channel: 'email', kind: 'digest', at });
    }
  }

  // 4. Weekly summary (leads, viewers/management, heads)
  if (settings.weekly?.enabled !== false && dow(today) === Number(settings.weekly?.weekday ?? 1) && !opts.skipDigest) {
    const recips = users.filter(u => u.active !== false && (u.roles?.includes('lead') || u.roles?.includes('viewer') || (settings.headUserIds || []).includes(u.id)));
    const open = instances.filter(i => i.status !== 'completed');
    const overdueT = tasks.filter(t => !isClosed(t) && openInst.has(t.instanceId) && t.dueDate < today);
    const weekT = tasks.filter(t => !isClosed(t) && openInst.has(t.instanceId) && t.dueDate >= today && t.dueDate <= addDays(today, 7));
    const fyStart = `${fyStartYear(today, settings.fyStartMonth)}-${String(settings.fyStartMonth || 4).padStart(2, '0')}-01`;
    const sc = complianceScore(instances, fyStart, today, today);
    for (const u of recips) {
      const key = `weekly|${u.id}|${today}`;
      if (sent.has(key)) continue;
      const vars = {
        name: u.name, date: fmt(today), open_count: open.length, overdue_count: overdueT.length, week_count: weekT.length,
        score: sc.pct == null ? 'n/a' : `${sc.pct}% (${sc.onTime}/${sc.total})`,
        list: open.sort((a, b) => a.dueDate.localeCompare(b.dueDate)).slice(0, 25).map(i => `• ${i.obligationName} – ${i.periodLabel} – due ${fmt(i.dueDate)}`).join('\n'),
        link: `${settings.appUrl || ''}/#/dashboard`,
      };
      const t = tplMail.weekly;
      if (u.email && settings.channels?.email !== false) out.emails.push({ to: u.email, toUserId: u.id, subject: renderTemplate(t.subject, vars), text: renderTemplate(t.body, vars), kind: 'weekly', at });
      out.logs.push({ key, userId: u.id, channel: 'email', kind: 'weekly', at });
    }
  }
  return out;
}
