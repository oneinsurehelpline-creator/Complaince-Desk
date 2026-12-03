// ComplianceDesk Cloud Functions (Firebase Functions v2, Node 20, ESM).
//
//  dailyRun        – every day 08:00 IST: create upcoming cycles, send reminders, escalations and
//                    the daily digest (and the weekly summary on the configured weekday).
//  sendOutboxEmail – sends any email queued in `outbox` by the app (review requests, rejections,
//                    reassignments…) through Resend.
//  reconcileTask   – when an external user (auditor, consultant…) closes a task, finishes the
//                    work their browser can't see: recalculates dependent task dates, tells the
//                    next steps' owners they can start, and marks the cycle complete.
//  sendPush        – sends a web push (Firebase Cloud Messaging) for every notification created
//                    with push:true to all of the recipient's registered devices.
//
// The scheduling logic lives in ./shared (copied from public/js/shared at deploy time by
// `npm run copy-shared`), so the browser and the server use exactly the same rules.
//
// Secrets: RESEND_API_KEY (firebase functions:secrets:set RESEND_API_KEY). Never in client code.
// Params:  MAIL_FROM e.g. "ComplianceDesk <compliance@oneinsure.com>" (set in functions/.env).

import { onSchedule } from 'firebase-functions/v2/scheduler';
import { onDocumentCreated, onDocumentUpdated } from 'firebase-functions/v2/firestore';
import { defineSecret, defineString } from 'firebase-functions/params';
import { logger } from 'firebase-functions/v2';
import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { getMessaging } from 'firebase-admin/messaging';
import { runAutomation, stepRecipients } from './shared/automation.js';
import { withDefaults, isClosed } from './shared/defaults.js';
import { recalcInstance, instanceCompletion, depsMet } from './shared/engine.js';
import { todayIST, addDays } from './shared/dates.js';

initializeApp();
const fs = getFirestore();
const RESEND_API_KEY = defineSecret('RESEND_API_KEY');
const MAIL_FROM = defineString('MAIL_FROM', { default: 'ComplianceDesk <onboarding@resend.dev>' });
const REGION = 'asia-south1'; // Mumbai

async function all(col, q) {
  const snap = await (q || fs.collection(col)).get();
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}

async function sendEmail({ to, subject, text }) {
  const key = RESEND_API_KEY.value();
  if (!key) throw new Error('RESEND_API_KEY is not set');
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: MAIL_FROM.value(), to: [to], subject, text }),
  });
  if (!res.ok) throw new Error(`Resend ${res.status}: ${await res.text()}`);
  return (await res.json()).id;
}

async function commitAll(ops) {
  for (let i = 0; i < ops.length; i += 450) {
    const b = fs.batch();
    ops.slice(i, i + 450).forEach(([ref, data]) => b.set(ref, data));
    await b.commit();
  }
}

export const dailyRun = onSchedule(
  { schedule: '0 8 * * *', timeZone: 'Asia/Kolkata', region: REGION, secrets: [RESEND_API_KEY], timeoutSeconds: 540, memory: '512MiB' },
  async () => {
    const today = todayIST();
    const settingsDoc = await fs.doc('settings/global').get();
    const settings = withDefaults(settingsDoc.exists ? settingsDoc.data() : {});
    const since = new Date(Date.now() - 120 * 864e5).toISOString();
    const [users, obligations, templates, instances, tasks, reminderLog] = await Promise.all([
      all('users'), all('obligations'), all('templates'), all('instances'), all('tasks'),
      all('reminderLog', fs.collection('reminderLog').where('at', '>=', since)),
    ]);
    const res = runAutomation({ settings, users, obligations, templates, instances, tasks, reminderLog }, today);
    logger.info(`dailyRun ${today}: ${res.newInstances.length} cycles, ${res.newTasks.length} tasks, ${res.notifications.length} notifications, ${res.emails.length} emails`);

    const ops = [];
    res.newInstances.forEach(d => ops.push([fs.collection('instances').doc(d.id), d]));
    res.newTasks.forEach(d => ops.push([fs.collection('tasks').doc(d.id), d]));
    res.notifications.forEach(d => ops.push([fs.collection('notifications').doc(), d]));
    res.logs.forEach(d => ops.push([fs.collection('reminderLog').doc(), d]));
    // Emails are sent directly here (not via outbox trigger) and recorded in outbox with their result.
    for (const e of res.emails) {
      const rec = { ...e, status: 'sent', sentAt: new Date().toISOString() };
      try { rec.providerId = await sendEmail(e); } catch (err) { rec.status = 'failed'; rec.error = String(err.message || err); logger.error('email failed', e.to, err); }
      ops.push([fs.collection('outbox').doc(), { ...rec, direct: true }]);
    }
    ops.push([fs.collection('audit').doc(), {
      at: new Date().toISOString(), userId: 'system', userName: 'Scheduler', action: 'scheduler', entity: 'system', entityId: '-',
      summary: `Daily run ${today}: ${res.newInstances.length} cycles created, ${res.notifications.length} notifications, ${res.emails.length} emails`,
    }]);
    await commitAll(ops);

    // Housekeeping: drop read notifications older than 90 days
    const old = await fs.collection('notifications').where('at', '<', addDays(today, -90)).where('read', '==', true).limit(400).get();
    if (!old.empty) { const b = fs.batch(); old.docs.forEach(d => b.delete(d.ref)); await b.commit(); }
  },
);

export const reconcileTask = onDocumentUpdated(
  { document: 'tasks/{id}', region: REGION },
  async (event) => {
    const before = event.data?.before.data() || {};
    const after = event.data?.after.data();
    if (!after?.reconcileRequestedAt || after.reconcileRequestedAt === before.reconcileRequestedAt) return;
    const instRef = fs.doc(`instances/${after.instanceId}`);
    const instSnap = await instRef.get();
    if (!instSnap.exists) return;
    const inst = { id: instSnap.id, ...instSnap.data() };
    const settingsDoc = await fs.doc('settings/global').get();
    const settings = withDefaults(settingsDoc.exists ? settingsDoc.data() : {});
    const tasks = await all('tasks', fs.collection('tasks').where('instanceId', '==', inst.id));
    const batch = fs.batch();
    const at = new Date().toISOString();

    for (const c of recalcInstance(inst, tasks, settings)) {
      batch.update(fs.doc(`tasks/${c.id}`), { dueDate: c.dueDate, updatedAt: at });
      const t = tasks.find(x => x.id === c.id); if (t) t.dueDate = c.dueDate;
    }
    if (isClosed(after)) {
      const [users, obligations] = await Promise.all([all('users'), all('obligations')]);
      const unblocked = tasks.filter(x => !isClosed(x) && (x.deps || []).includes(event.params.id) && depsMet(x, tasks));
      for (const x of unblocked) {
        for (const userId of stepRecipients(x, 'ready', { users, obligations, tasks })) {
          batch.set(fs.collection('notifications').doc(), {
            userId, kind: 'unblocked', title: `Ready to start: ${x.name}`, body: `"${after.name}" is done.`,
            link: `#/task/${encodeURIComponent(x.id)}`, taskId: x.id, read: false, at,
            push: settings.channels?.push !== false && x.notify?.push !== false,
          });
        }
      }
    }
    const comp = instanceCompletion(inst, tasks);
    if (comp.status !== inst.status || comp.completedAt !== inst.completedAt) {
      batch.update(instRef, { ...comp, updatedAt: at });
      if (comp.status === 'completed') {
        batch.set(fs.collection('audit').doc(), {
          at, userId: 'system', userName: 'System', action: 'instance_completed', entity: 'instance', entityId: inst.id,
          summary: `${inst.obligationName} – ${inst.periodLabel} completed ${comp.onTime ? 'on time' : 'late'}`,
        });
      }
    }
    await batch.commit();
  },
);

export const sendPush = onDocumentCreated(
  { document: 'notifications/{id}', region: REGION },
  async (event) => {
    const d = event.data?.data();
    if (!d || !d.push || !d.userId) return;
    const settingsDoc = await fs.doc('settings/global').get();
    const settings = withDefaults(settingsDoc.exists ? settingsDoc.data() : {});
    if (settings.channels?.push === false && !d.force) return;
    const user = await fs.doc(`users/${d.userId}`).get();
    if (!user.exists || user.data().active === false || user.data().notifyPush === false) return;
    const toks = await fs.collection('pushTokens').where('userId', '==', d.userId).get();
    if (toks.empty) return;
    const tokens = toks.docs.map(x => x.id);
    const res = await getMessaging().sendEachForMulticast({
      tokens,
      // Data-only message: public/sw.js decides how to display it (skipped while the app is visible).
      data: { title: String(d.title || 'ComplianceDesk'), body: String(d.body || ''), link: String(d.link || ''), tag: String(d.taskId || event.params.id), force: d.force ? '1' : '0' },
      webpush: { headers: { Urgency: 'high', TTL: '86400' } },
    });
    // Drop tokens of uninstalled / expired devices
    const dead = [];
    res.responses.forEach((r, i) => {
      const code = r.error?.code || '';
      if (code === 'messaging/registration-token-not-registered' || code === 'messaging/invalid-registration-token' || code === 'messaging/invalid-argument') dead.push(tokens[i]);
      else if (r.error) logger.warn('push failed', code, r.error.message);
    });
    if (dead.length) { const b = fs.batch(); dead.forEach(t => b.delete(fs.collection('pushTokens').doc(t))); await b.commit(); }
    await fs.collection('reminderLog').add({
      key: `push|${event.params.id}`, taskId: d.taskId || null, userId: d.userId, channel: 'push', kind: d.kind || 'push',
      at: new Date().toISOString(), sent: res.successCount, failed: res.failureCount,
    });
  },
);

export const sendOutboxEmail = onDocumentCreated(
  { document: 'outbox/{id}', region: REGION, secrets: [RESEND_API_KEY] },
  async (event) => {
    const d = event.data?.data();
    if (!d || d.direct || d.status !== 'queued') return;
    try {
      const providerId = await sendEmail(d);
      await event.data.ref.update({ status: 'sent', sentAt: new Date().toISOString(), providerId });
      await fs.collection('reminderLog').add({ key: `outbox|${event.params.id}`, taskId: d.taskId || null, userId: d.toUserId || null, channel: 'email', kind: d.kind || 'email', at: new Date().toISOString() });
    } catch (err) {
      logger.error('outbox send failed', err);
      await event.data.ref.update({ status: 'failed', error: String(err.message || err) });
    }
  },
);
