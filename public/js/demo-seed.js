// Demo mode only: builds realistic sample data (cycles since the start of this FY with
// simulated progress) so every screen has something to show.

import { db } from './data.js';
import { DEFAULT_SETTINGS } from './shared/defaults.js';
import { DEMO_USERS, DEMO_HEADS, SEED_OBLIGATIONS, SEED_TEMPLATES, seedHolidays } from './shared/seed.js';
import { generateDue, instanceCompletion } from './shared/engine.js';
import { runAutomation } from './shared/automation.js';
import { todayIST, addDays, diffDays, fyStartYear } from './shared/dates.js';

function rng(str) { // deterministic 0..1 from a string
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return ((h >>> 0) % 10000) / 10000;
}
const iso = d => `${d}T10:30:00.000Z`;

export async function seedDemo() {
  const today = todayIST();
  const base = typeof location !== 'undefined' ? location.origin + location.pathname.replace(/index\.html$/, '').replace(/\/$/, '') : '';
  const settings = { ...DEFAULT_SETTINGS, holidays: seedHolidays(), headUserIds: DEMO_HEADS, appUrl: base };
  const users = DEMO_USERS;
  const fyStart = `${fyStartYear(today, 4)}-04-01`;
  const gen = generateDue({ obligations: SEED_OBLIGATIONS, templates: SEED_TEMPLATES, instances: [], settings, users }, today, { backfillFrom: fyStart });

  const instances = [], tasks = [], files = [], comments = [];
  for (const { instance, tasks: ts } of gen) {
    if (instance.eventDate && instance.eventDate < today) instance.eventConfirmed = true;
    const byId = Object.fromEntries(ts.map(t => [t.id, t]));
    ts.sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.order - b.order);
    for (const t of ts) {
      const r = rng(t.id), r2 = rng(t.id + 'x');
      const depsDone = t.deps.every(id => byId[id]?.status === 'done');
      const n = diffDays(t.dueDate, today);
      if (!depsDone) { t.status = 'not_started'; continue; }
      if (n < 0) {
        if (r < 0.07 && -n <= 25) { t.status = r2 < 0.5 ? 'in_progress' : 'not_started'; if (t.status === 'in_progress') t.startedAt = iso(addDays(t.dueDate, -2)); continue; }
        let done = r2 < 0.13 ? addDays(t.dueDate, 1 + Math.floor(r * 40) % 4) : addDays(t.dueDate, -(Math.floor(r * 10) % 4));
        if (done > today) done = today;
        t.status = 'done'; t.startedAt = iso(addDays(done, -3)); t.submittedAt = iso(done); t.completedAt = iso(done);
        t.checklist.forEach(c => (c.done = true));
        t.requiredFields.forEach(k => {
          t.fields[k] = k === 'filingDate' || k === 'meetingDate' ? done : k === 'amountPaid' ? String(200 + Math.floor(r * 4000)) :
            k === 'srn' ? `AB${String(Math.floor(r * 1e7)).padStart(7, '0')}` : k === 'arn' ? `AA27${String(Math.floor(r2 * 1e9))}` : `ACK-${Math.floor(r * 1e8)}`;
        });
        t.requiredDocs.forEach(d => {
          const fid = db.newId('f_');
          d.fileId = fid;
          files.push({ id: fid, taskId: t.id, instanceId: t.instanceId, docName: d.name, name: `${d.name.replace(/[^\w]+/g, '_')}.pdf`, size: 120000 + Math.floor(r * 400000), type: 'application/pdf', storage: 'demo', uploadedBy: t.ownerId, at: iso(done), deleted: false });
        });
      } else if (n <= 10) {
        t.status = r < 0.35 ? 'in_progress' : (r < 0.5 && t.reviewerId ? 'submitted' : 'not_started');
        if (t.status !== 'not_started') t.startedAt = iso(addDays(today, -1));
        if (t.status === 'submitted') { t.submittedAt = iso(addDays(today, -1)); t.checklist.forEach(c => (c.done = true)); }
      } else t.status = 'not_started';
    }
    Object.assign(instance, instanceCompletion(instance, ts));
    instances.push(instance); tasks.push(...ts);
  }

  // A few comments on open work
  const open = tasks.filter(t => t.status === 'in_progress').slice(0, 3);
  open.forEach((t, i) => comments.push({ id: db.newId('c_'), taskId: t.id, userId: t.ownerId, text: i === 0 ? 'Waiting on final numbers from Accounts, should have them by tomorrow. @Anirudh Baradwaj FYI.' : 'Started on this, draft ready for review soon.', mentions: i === 0 ? ['anirudh.baradwaj@oneinsure.com'] : [], at: iso(addDays(today, -1)) }));

  const audit = [{ id: db.newId('a_'), at: new Date().toISOString(), userId: 'system', userName: 'System', action: 'seed', entity: 'system', entityId: '-', summary: `Demo data created: ${SEED_OBLIGATIONS.length} obligations, ${SEED_TEMPLATES.length} templates, ${instances.length} cycles, ${tasks.length} tasks` }];

  await db.batch([
    { col: 'settings', doc: settings },
    ...users.map(doc => ({ col: 'users', doc })),
    ...SEED_TEMPLATES.map(doc => ({ col: 'templates', doc })),
    ...SEED_OBLIGATIONS.map(doc => ({ col: 'obligations', doc })),
    ...instances.map(doc => ({ col: 'instances', doc })),
    ...tasks.map(doc => ({ col: 'tasks', doc })),
    ...files.map(doc => ({ col: 'files', doc })),
    ...comments.map(doc => ({ col: 'comments', doc })),
    ...audit.map(doc => ({ col: 'audit', doc })),
  ]);

  // Run today's scheduler once so notifications / outbox have content
  const res = runAutomation({ settings, users, obligations: SEED_OBLIGATIONS, templates: SEED_TEMPLATES, instances, tasks, reminderLog: [] }, today, { skipGenerate: true });
  await db.batch([
    ...res.notifications.map(n => ({ col: 'notifications', doc: { ...n, id: db.newId('n_') } })),
    ...res.emails.map(e => ({ col: 'outbox', doc: { ...e, id: db.newId('o_'), status: 'simulated' } })),
    ...res.logs.map(l => ({ col: 'reminderLog', doc: { ...l, id: db.newId('r_') } })),
  ]);
}
