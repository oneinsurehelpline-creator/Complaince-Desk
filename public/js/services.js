// Business actions: every state change goes through here so it is validated, audited and notified.
import { db } from './data.js';
import { CONFIG } from './config.js';
import { me, userName } from './ui.js';
import { todayIST, nowISO, diffDays, addDays, fmt, makeCalendar } from './shared/dates.js';
import { recalcInstance, instanceCompletion, depsMet, buildInstance, generateDue, dueDateFor } from './shared/engine.js';
import { runAutomation, renderTemplate, taskVars, stepRecipients, stepChannels, STEP_EVENTS } from './shared/automation.js';
import { isClosed, isExternalUser } from './shared/defaults.js';
import { storeFile } from './files.js';

// ------------------------------------------------------------------ audit & notifications
export async function audit(action, entity, entityId, summary, extra = {}) {
  const u = me();
  await db.put('audit', { id: db.newId('a_'), at: nowISO(), userId: u?.id || 'system', userName: u?.name || 'System', action, entity, entityId, summary, ...extra });
}
export async function notify(userIds, { title, body = '', link = '', taskId = null, kind = 'info', push = true }) {
  const ids = [...new Set(userIds.filter(Boolean))].filter(id => id !== me()?.id);
  const s = db.settings();
  const pushOn = push && s.channels?.push !== false;
  if (!ids.length || (s.channels?.inapp === false && !pushOn)) return;
  const hidden = s.channels?.inapp === false ? { hidden: true } : {};
  await db.batch(ids.map(userId => ({ col: 'notifications', doc: { id: db.newId('n_'), userId, title, body, link, taskId, kind, read: false, at: nowISO(), push: pushOn && db.get('users', userId)?.notifyPush !== false, ...hidden } })));
}

/**
 * Notify everyone the step's notification settings name for this event (template → task.notify),
 * on the step's channels: bell always, push and email when enabled for the step and the user.
 */
export async function stepNotify(t, event, { title, body = '', kind = event, vars = {}, also = [] }) {
  const s = db.settings();
  const ctx = { users: db.all('users'), obligations: db.all('obligations'), tasks: db.all('tasks') };
  const ids = [...new Set([...stepRecipients(t, event, ctx), ...also])].filter(id => id && id !== me()?.id);
  if (!ids.length) return;
  const link = taskLink(t);
  const notifs = [], mailTo = [];
  for (const id of ids) {
    const u = db.get('users', id);
    if (!u || u.active === false) continue;
    const ch = stepChannels(t, u, s);
    if (s.channels?.inapp !== false || ch.push) {
      notifs.push({ col: 'notifications', doc: { id: db.newId('n_'), userId: id, title, body, link, taskId: t.id, kind, read: false, at: nowISO(), push: ch.push, ...(s.channels?.inapp === false ? { hidden: true } : {}) } });
    }
    if (ch.email) mailTo.push(id);
  }
  if (notifs.length) await db.batch(notifs);
  const tplKey = STEP_EVENTS.find(e => e.key === event)?.tpl;
  if (mailTo.length && tplKey) await email(mailTo, tplKey, t, vars);
}
/** Queue an email in the outbox. Cloud Functions send it (production); demo mode just records it. */
export async function email(userIds, tplKey, task, extra = {}) {
  const s = db.settings();
  if (s.channels?.email === false || task?.notify?.email === false) return;
  const ctx = { users: db.all('users'), obligations: db.all('obligations'), instances: db.all('instances'), settings: s, today: todayIST() };
  const docs = [];
  for (const id of new Set(userIds.filter(Boolean))) {
    if (id === me()?.id) continue;
    const u = db.get('users', id);
    if (!u?.email || u.notifyEmail === false) continue;
    const vars = taskVars(task, ctx, { name: u.name, ...extra });
    const t = s.emailTemplates[tplKey] || { subject: '{{task}}', body: '' };
    docs.push({ col: 'outbox', doc: { id: db.newId('o_'), to: u.email, toUserId: id, subject: renderTemplate(t.subject, vars), text: renderTemplate(t.body, vars), kind: tplKey, taskId: task.id, at: nowISO(), status: CONFIG.mode === 'demo' ? 'simulated' : 'queued' } });
  }
  if (docs.length) await db.batch(docs);
}
/** Who outside the staff may read a task's comments/files (owner + reviewer; staff always can). */
const visibleTo = t => [...new Set([t.ownerId, t.reviewerId, me()?.id].filter(Boolean))];
const leads = () => db.all('users').filter(u => u.active !== false && u.roles?.includes('lead')).map(u => u.id);
const taskLink = t => `#/task/${encodeURIComponent(t.id)}`;

// ------------------------------------------------------------------ task helpers
export function taskFiles(taskId) { return db.where('files', f => f.taskId === taskId && !f.deleted).sort((a, b) => (a.at || '').localeCompare(b.at || '')); }
export function instanceTasks(instanceId) { return db.where('tasks', t => t.instanceId === instanceId).sort((a, b) => a.order - b.order); }

/** What's still missing before this task can be closed? */
export function missingForClose(t) {
  const miss = [];
  (t.checklist || []).forEach(c => { if (c.mandatory && !c.done) miss.push(`Checklist: ${c.text}`); });
  const files = taskFiles(t.id);
  (t.requiredDocs || []).forEach(d => { if (!files.some(f => f.docName === d.name)) miss.push(`Document: ${d.name}`); });
  const cf = db.settings().customFields;
  (t.requiredFields || []).forEach(k => { if (!String(t.fields?.[k] ?? '').trim()) miss.push(`Field: ${cf.find(f => f.key === k)?.label || k}`); });
  return miss;
}
export function blockingDeps(t) {
  return (t.deps || []).map(id => db.get('tasks', id)).filter(d => d && !isClosed(d));
}

async function updateTask(t, patch, action, summary, extra = {}) {
  const next = await db.patch('tasks', t.id, patch);
  await audit(action, 'task', t.id, summary, { instanceId: t.instanceId, ...extra });
  return next;
}

/** After a task closes: recalc dependent dates, tell owners of newly-unblocked tasks, update instance. */
async function afterTaskChange(t) {
  // An external user's browser only holds their own tasks, so the rest of the cycle (dependent
  // dates, "ready" notifications, cycle completion) is reconciled server-side by the
  // reconcileTask Cloud Function.
  if (CONFIG.mode === 'firebase' && isExternalUser(me())) { await db.patch('tasks', t.id, { reconcileRequestedAt: nowISO() }); return; }
  const inst = db.get('instances', t.instanceId);
  if (!inst) return;
  const tasks = instanceTasks(inst.id);
  const changes = recalcInstance(inst, tasks, db.settings());
  if (changes.length) await db.batch(changes.map(c => ({ col: 'tasks', doc: { ...db.get('tasks', c.id), dueDate: c.dueDate } })));
  if (isClosed(t)) {
    const fresh = instanceTasks(inst.id);
    const unblocked = fresh.filter(x => !isClosed(x) && (x.deps || []).includes(t.id) && depsMet(x, fresh));
    for (const x of unblocked) await stepNotify(x, 'ready', { title: `Ready to start: ${x.name}`, body: `"${t.name}" is done. Due ${fmt(x.dueDate)}.`, kind: 'unblocked' });
  }
  const comp = instanceCompletion(inst, instanceTasks(inst.id));
  if (comp.status !== inst.status || comp.completedAt !== inst.completedAt) {
    await db.patch('instances', inst.id, comp);
    if (comp.status === 'completed') await audit('instance_completed', 'instance', inst.id, `${inst.obligationName} – ${inst.periodLabel} completed ${comp.onTime ? 'on time' : 'late'}`);
  }
}

// ------------------------------------------------------------------ task actions
export const taskActions = {
  async start(t) {
    const b = blockingDeps(t);
    if (b.length) throw new Error(`Waiting for: ${b.map(x => x.name).join(', ')}`);
    await updateTask(t, { status: 'in_progress', startedAt: t.startedAt || nowISO() }, 'status', `Started "${t.name}"`, { before: t.status, after: 'in_progress' });
  },
  async submit(t) {
    const b = blockingDeps(t);
    if (b.length) throw new Error(`Waiting for: ${b.map(x => x.name).join(', ')}`);
    const miss = missingForClose(t);
    if (miss.length) throw new Error(`Complete these first:\n• ${miss.join('\n• ')}`);
    const needsReview = t.reviewerId && t.reviewerId !== t.ownerId;
    if (needsReview) {
      const n = await updateTask(t, { status: 'submitted', submittedAt: nowISO(), startedAt: t.startedAt || nowISO(), rejection: null }, 'status', `Submitted "${t.name}" for review`, { before: t.status, after: 'submitted' });
      await stepNotify(n, 'submitted', { title: `Review needed: ${t.name}`, body: `Submitted by ${userName(t.ownerId)}`, kind: 'review' });
    } else {
      const n = await updateTask(t, { status: 'done', submittedAt: nowISO(), completedAt: nowISO(), startedAt: t.startedAt || nowISO() }, 'status', `Completed "${t.name}"`, { before: t.status, after: 'done' });
      await stepNotify(n, 'done', { title: `Completed: ${t.name}`, body: `by ${me().name}`, kind: 'completed' });
      await afterTaskChange(db.get('tasks', t.id));
    }
  },
  async approve(t) {
    const n = await updateTask(t, { status: 'done', completedAt: nowISO(), approvedBy: me().id }, 'approved', `Approved "${t.name}"`, { before: t.status, after: 'done' });
    await stepNotify(n, 'done', { title: `Approved: ${t.name}`, body: `by ${me().name}`, kind: 'approved' });
    await afterTaskChange(db.get('tasks', t.id));
  },
  async reject(t, reason) {
    if (!reason) throw new Error('A reason is required');
    const n = await updateTask(t, { status: 'in_progress', rejection: { reason, by: me().id, at: nowISO() } }, 'rejected', `Sent back "${t.name}"`, { reason, before: t.status, after: 'in_progress' });
    await stepNotify(n, 'rejected', { title: `Sent back: ${t.name}`, body: reason, kind: 'rejected', vars: { reason, reviewer: me().name } });
  },
  async block(t, reason) {
    await updateTask(t, { status: 'blocked', blockedReason: reason, prevStatus: t.status }, 'status', `Marked "${t.name}" blocked`, { reason, before: t.status, after: 'blocked' });
    await notify(leads(), { title: `Blocked: ${t.name}`, body: reason, link: taskLink(t), taskId: t.id, kind: 'blocked' });
  },
  async unblock(t) {
    const to = t.prevStatus && t.prevStatus !== 'blocked' ? t.prevStatus : 'in_progress';
    await updateTask(t, { status: to, blockedReason: null }, 'status', `Unblocked "${t.name}"`, { before: 'blocked', after: to });
  },
  async requestNA(t, reason) {
    if (has('lead', 'admin')) {
      await updateTask(t, { status: 'na', naReason: reason, completedAt: nowISO(), naApprovedBy: me().id }, 'status', `Marked "${t.name}" N/A`, { reason, before: t.status, after: 'na' });
      await afterTaskChange(db.get('tasks', t.id));
    } else {
      await updateTask(t, { status: 'na_pending', naReason: reason, prevStatus: t.status }, 'status', `Requested N/A for "${t.name}"`, { reason, before: t.status, after: 'na_pending' });
      await notify(leads(), { title: `N/A approval needed: ${t.name}`, body: reason, link: taskLink(t), taskId: t.id, kind: 'na' });
    }
  },
  async approveNA(t) {
    await updateTask(t, { status: 'na', completedAt: nowISO(), naApprovedBy: me().id }, 'approved', `Approved N/A for "${t.name}"`, { before: t.status, after: 'na' });
    await notify([t.ownerId], { title: `N/A approved: ${t.name}`, link: taskLink(t), taskId: t.id });
    await afterTaskChange(db.get('tasks', t.id));
  },
  async rejectNA(t, reason) {
    const to = t.prevStatus && !['na_pending', 'na'].includes(t.prevStatus) ? t.prevStatus : 'in_progress';
    await updateTask(t, { status: to, naReason: null }, 'rejected', `Rejected N/A for "${t.name}"`, { reason, before: t.status, after: to });
    await notify([t.ownerId], { title: `N/A rejected: ${t.name}`, body: reason, link: taskLink(t), taskId: t.id });
  },
  async reopen(t, reason) {
    await updateTask(t, { status: 'in_progress', completedAt: null, submittedAt: null }, 'reopened', `Reopened "${t.name}"`, { reason, before: t.status, after: 'in_progress' });
    await notify([t.ownerId], { title: `Reopened: ${t.name}`, body: reason, link: taskLink(t), taskId: t.id });
    await afterTaskChange(db.get('tasks', t.id));
  },
  async reassign(t, userId, reason) {
    if (userId === t.ownerId) return;
    const n = await updateTask(t, { ownerId: userId, reassignHistory: [...(t.reassignHistory || []), { from: t.ownerId, to: userId, by: me().id, at: nowISO(), reason }] },
      'reassigned', `Reassigned "${t.name}" from ${userName(t.ownerId)} to ${userName(userId)}`, { reason, before: t.ownerId, after: userId });
    await notify([userId], { title: `Assigned to you: ${t.name}`, body: `Due ${fmt(t.dueDate)}`, link: taskLink(t), taskId: t.id, kind: 'assigned' });
    await email([userId], 'assigned', n);
  },
  async setReviewer(t, userId) {
    await updateTask(t, { reviewerId: userId || null }, 'edited', `Reviewer for "${t.name}" set to ${userName(userId)}`, { before: t.reviewerId, after: userId });
  },
  async changeDeadline(t, date, reason) {
    if (!reason) throw new Error('A reason is required');
    await updateTask(t, { dueDate: date, manualDue: true }, 'deadline_changed', `Deadline of "${t.name}" changed ${fmt(t.dueDate)} → ${fmt(date)}`, { reason, before: t.dueDate, after: date });
    await notify([t.ownerId, t.reviewerId], { title: `Deadline changed: ${t.name}`, body: `${fmt(t.dueDate)} → ${fmt(date)}: ${reason}`, link: taskLink(t), taskId: t.id });
    await afterTaskChange(db.get('tasks', t.id));
  },
  async snooze(t, until) {
    await updateTask(t, { snoozedUntil: until }, 'snoozed', `Reminders for "${t.name}" snoozed until ${fmt(until)}`);
  },
  async toggleCheck(t, i) {
    const checklist = t.checklist.map((c, j) => (j === i ? { ...c, done: !c.done } : c));
    await updateTask(t, { checklist }, 'checklist', `${checklist[i].done ? 'Ticked' : 'Unticked'} "${checklist[i].text}" on "${t.name}"`);
  },
  async addCheck(t, text) {
    await updateTask(t, { checklist: [...(t.checklist || []), { text, mandatory: false, done: false }] }, 'checklist', `Added checklist item "${text}" to "${t.name}"`);
  },
  async saveFields(t, values) {
    const before = t.fields || {};
    const changed = Object.keys(values).filter(k => String(before[k] ?? '') !== String(values[k] ?? ''));
    if (!changed.length) return;
    await updateTask(t, { fields: { ...before, ...values } }, 'fields', `Updated ${changed.join(', ')} on "${t.name}"`, { before: Object.fromEntries(changed.map(k => [k, before[k] ?? ''])), after: Object.fromEntries(changed.map(k => [k, values[k]])) });
  },
  async upload(t, file, docName = '') {
    const id = db.newId('f_');
    const meta = await storeFile(id, t.id, file);
    await db.put('files', { id, taskId: t.id, instanceId: t.instanceId, docName, name: file.name, size: file.size, type: file.type, uploadedBy: me().id, at: nowISO(), deleted: false, visibleTo: visibleTo(t), ...meta });
    await audit('file_uploaded', 'task', t.id, `Uploaded "${file.name}"${docName ? ` as ${docName}` : ''} on "${t.name}"`, { instanceId: t.instanceId });
  },
  async addLink(t, name, url, docName = '') {
    if (!/^https?:\/\//i.test(url)) throw new Error('Link must start with http:// or https://');
    const id = db.newId('f_');
    await db.put('files', { id, taskId: t.id, instanceId: t.instanceId, docName, name, url, storage: 'link', uploadedBy: me().id, at: nowISO(), deleted: false, visibleTo: visibleTo(t) });
    await audit('file_uploaded', 'task', t.id, `Added link "${name}"${docName ? ` as ${docName}` : ''} on "${t.name}"`, { instanceId: t.instanceId });
  },
  async removeFile(f, reason) {
    await db.patch('files', f.id, { deleted: true, deletedBy: me().id, deletedAt: nowISO(), deleteReason: reason });
    await audit('file_deleted', 'task', f.taskId, `Removed file "${f.name}" (soft delete)`, { reason });
  },
  async comment(t, text) {
    const users = db.all('users');
    const mentions = users.filter(u => text.includes(`@${u.name}`)).map(u => u.id);
    await db.put('comments', { id: db.newId('c_'), taskId: t.id, userId: me().id, text, mentions, at: nowISO(), visibleTo: visibleTo(t) });
    await notify([...mentions, t.ownerId, t.reviewerId], { title: `${me().name} commented on ${t.name}`, body: text.slice(0, 140), link: taskLink(t), taskId: t.id, kind: 'comment' });
  },
};
function has(...r) { return !!me()?.roles?.some(x => r.includes(x)); }

// ------------------------------------------------------------------ instance actions
export const instanceActions = {
  /** Set/confirm the event date (e.g. AGM held on…). Due date and open task dates recalculate. */
  async setEventDate(inst, date, reason = '') {
    const ob = db.get('obligations', inst.obligationId);
    const s = db.settings(); const cal = makeCalendar(s);
    const period = inst.periodStart ? { start: inst.periodStart, end: inst.periodEnd } : { start: date, end: date };
    const due = ob ? dueDateFor(ob, period, cal, date) : inst.dueDate;
    const next = await db.patch('instances', inst.id, { eventDate: date, eventConfirmed: true, dueDate: due, originalDueDate: due });
    await audit('event_date', 'instance', inst.id, `${inst.eventName || 'Event'} date for ${inst.obligationName} – ${inst.periodLabel} set to ${fmt(date)} (due date ${fmt(due)})`, { before: inst.eventDate, after: date, reason });
    const tasks = instanceTasks(inst.id);
    const changes = recalcInstance(next, tasks, s);
    if (changes.length) await db.batch(changes.map(c => ({ col: 'tasks', doc: { ...db.get('tasks', c.id), dueDate: c.dueDate } })));
    const owners = [...new Set(tasks.filter(t => !isClosed(t)).map(t => t.ownerId))];
    await notify(owners, { title: `Dates updated: ${inst.obligationName}`, body: `${inst.eventName || 'Event'} date set to ${fmt(date)}. ${changes.length} task deadline(s) moved.`, link: `#/instance/${encodeURIComponent(inst.id)}` });
    return changes.length;
  },
  /** Regulator extension: move the due date and shift all open task dates by the same number of days. */
  async extend(inst, newDue, reason, ref) {
    const delta = diffDays(newDue, inst.dueDate);
    await db.patch('instances', inst.id, { dueDate: newDue, extensions: [...(inst.extensions || []), { from: inst.dueDate, to: newDue, reason, ref, by: me().id, at: nowISO() }] });
    const open = instanceTasks(inst.id).filter(t => !isClosed(t));
    await db.batch(open.map(t => ({ col: 'tasks', doc: { ...t, dueDate: addDays(t.dueDate, delta), manualDue: true } })));
    await audit('extension', 'instance', inst.id, `Due date of ${inst.obligationName} – ${inst.periodLabel} extended ${fmt(inst.dueDate)} → ${fmt(newDue)}`, { reason, ref, before: inst.dueDate, after: newDue });
    await notify([...new Set(open.map(t => t.ownerId))], { title: `Extension: ${inst.obligationName}`, body: `New due date ${fmt(newDue)}. ${reason}`, link: `#/instance/${encodeURIComponent(inst.id)}` });
  },
  /** Manually start a cycle for an event-based or one-time obligation. */
  async trigger(ob, eventDate, label) {
    const tpl = db.get('templates', ob.templateId);
    const key = `${ob.id}_EV${eventDate.replace(/-/g, '')}_${Date.now().toString(36).slice(-4)}`;
    const { instance, tasks } = buildInstance(ob, tpl, null, db.settings(), db.all('users'), { eventDate, label: label || `${ob.dueRule?.eventName || 'Event'} on ${fmt(eventDate)}`, key, periodKey: `EV${eventDate}`, today: todayIST() });
    if (ob.dueRule?.type !== 'event') { instance.eventDate = null; }
    await db.batch([{ col: 'instances', doc: instance }, ...tasks.map(doc => ({ col: 'tasks', doc }))]);
    await audit('triggered', 'instance', instance.id, `Started ${ob.name} – ${instance.periodLabel} (due ${fmt(instance.dueDate)})`);
    for (const uid of new Set(tasks.map(t => t.ownerId))) await notify([uid], { title: `New: ${ob.name}`, body: `${tasks.filter(t => t.ownerId === uid).length} task(s) assigned to you. Due ${fmt(instance.dueDate)}.`, link: `#/instance/${encodeURIComponent(instance.id)}` });
    return instance;
  },
  async cancel(inst, reason) {
    const open = instanceTasks(inst.id).filter(t => !isClosed(t));
    await db.batch(open.map(t => ({ col: 'tasks', doc: { ...t, status: 'na', naReason: `Cycle cancelled: ${reason}`, completedAt: nowISO() } })));
    await db.patch('instances', inst.id, { status: 'cancelled', cancelledReason: reason });
    await audit('cancelled', 'instance', inst.id, `Cancelled ${inst.obligationName} – ${inst.periodLabel}`, { reason });
  },
};

// ------------------------------------------------------------------ scheduler
/** Create cycles that are due to be generated (Team Lead / Admin). */
export async function generateNow() {
  const gen = generateDue({ obligations: db.all('obligations'), templates: db.all('templates'), instances: db.all('instances'), settings: db.settings(), users: db.all('users') }, todayIST());
  await db.batch(gen.flatMap(g => [{ col: 'instances', doc: g.instance }, ...g.tasks.map(doc => ({ col: 'tasks', doc }))]));
  if (gen.length) await audit('generated', 'system', '-', `Generated ${gen.length} cycle(s): ${gen.map(g => `${g.instance.obligationName} ${g.instance.periodLabel}`).join('; ')}`);
  return gen.length;
}

/** Run the full daily job in the browser (demo mode, or manual catch-up). In production the Cloud Function does this. */
export async function runSchedulerNow(today = todayIST()) {
  const data = {
    settings: db.settings(), users: db.all('users'), obligations: db.all('obligations'), templates: db.all('templates'),
    instances: db.all('instances'), tasks: db.all('tasks'), reminderLog: db.all('reminderLog'),
  };
  const res = runAutomation(data, today);
  const status = CONFIG.mode === 'demo' ? 'simulated' : 'queued';
  await db.batch([
    ...res.newInstances.map(doc => ({ col: 'instances', doc })),
    ...res.newTasks.map(doc => ({ col: 'tasks', doc })),
    ...res.notifications.map(n => ({ col: 'notifications', doc: { ...n, id: db.newId('n_') } })),
    ...res.emails.map(e => ({ col: 'outbox', doc: { ...e, id: db.newId('o_'), status } })),
    ...res.logs.map(l => ({ col: 'reminderLog', doc: { ...l, id: db.newId('r_') } })),
  ]);
  await audit('scheduler', 'system', '-', `Scheduler run for ${fmt(today)}: ${res.newInstances.length} cycles, ${res.notifications.length} notifications, ${res.emails.length} emails`);
  return res;
}

// ------------------------------------------------------------------ people
/** Out-of-office: record leave and move open tasks due during it to the backup. */
export async function setLeave(u, from, to, backupId) {
  if (!backupId) throw new Error('Choose a backup person');
  await db.patch('users', u.id, { leave: [...(u.leave || []), { from, to }], backupId });
  const moving = db.where('tasks', t => t.ownerId === u.id && !isClosed(t) && t.dueDate >= from && t.dueDate <= to);
  for (const t of moving) await taskActions.reassign(t, backupId, `${u.name} on leave ${fmt(from)} – ${fmt(to)}`);
  await audit('leave', 'user', u.id, `${u.name} on leave ${fmt(from)} – ${fmt(to)}; ${moving.length} task(s) moved to ${userName(backupId)}`);
  return moving.length;
}
