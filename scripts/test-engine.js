// Quick sanity checks for the recurrence engine: node scripts/test-engine.js
import assert from 'node:assert/strict';
import { DEFAULT_SETTINGS } from '../public/js/shared/defaults.js';
import { SEED_OBLIGATIONS, SEED_TEMPLATES, DEMO_USERS, seedHolidays } from '../public/js/shared/seed.js';
import { periodsFor, dueDateFor, buildInstance, generateDue, describeRule } from '../public/js/shared/engine.js';
import { makeCalendar } from '../public/js/shared/dates.js';
import { runAutomation } from '../public/js/shared/automation.js';

const settings = { ...DEFAULT_SETTINGS, holidays: seedHolidays() };
const cal = makeCalendar(settings);
const ob = id => SEED_OBLIGATIONS.find(o => o.id === id);
const due = (id, from, to) => periodsFor(ob(id), from, to, settings).map(p => [p.label, dueDateFor(ob(id), p, cal)]);

// TDS quarterly: Q1->31 Jul, Q2->31 Oct, Q3->31 Jan, Q4->31 May (shifted earlier off Sundays)
const tds = due('ob_tds', '2026-06-30', '2027-03-31');
console.log('TDS', tds);
assert.deepEqual(tds.map(x => x[0]), ['Q1 FY26-27', 'Q2 FY26-27', 'Q3 FY26-27', 'Q4 FY26-27']);
assert.equal(tds[3][1], '2027-05-31');
// GSTR-3B monthly: 20th of next month
const g = due('ob_gstr3b', '2026-10-31', '2026-11-30');
console.log('GSTR-3B', g);
assert.equal(g[0][1], '2026-11-20');
// MSME-1 half-yearly
const m = due('ob_msme1', '2026-09-30', '2027-03-31');
console.log('MSME-1', m);
assert.equal(m[0][1], '2026-10-31'); assert.equal(m[1][1], '2027-04-30');
// Board within quarter
console.log('Board', due('ob_board', '2026-06-30', '2026-12-31'));
// ROC: event-based annual, AGM planned 30 Sep, due = AGM + 60
const p = periodsFor(ob('ob_roc'), '2026-03-31', '2026-03-31', settings)[0];
const b = buildInstance(ob('ob_roc'), SEED_TEMPLATES[0], p, settings, DEMO_USERS, {});
console.log('ROC', b.instance.periodLabel, b.instance.eventDate, b.instance.dueDate);
b.tasks.forEach(t => console.log('  ', t.dueDate, t.name, t.ownerId));
assert.equal(b.instance.eventDate, '2026-09-30');
for (const o of SEED_OBLIGATIONS) console.log(o.name.padEnd(50), describeRule(o));

const gen = generateDue({ obligations: SEED_OBLIGATIONS, templates: SEED_TEMPLATES, instances: [], settings, users: DEMO_USERS }, '2026-11-28');
console.log('generated', gen.length, gen.map(x => x.instance.id).join(', '));
const auto = runAutomation({ settings, users: DEMO_USERS, obligations: SEED_OBLIGATIONS, templates: SEED_TEMPLATES, instances: [], tasks: [], reminderLog: [] }, '2026-11-28');
console.log('automation', auto.newInstances.length, 'inst', auto.notifications.length, 'notifs', auto.emails.length, 'emails');
console.log('OK');
