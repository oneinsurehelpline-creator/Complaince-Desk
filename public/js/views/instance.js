// Process view for one cycle: summary, timeline (Gantt), stage-wise tasks, event date, extensions.
import { db } from '../data.js';
import { html, mount, on, icon, can, statusBadge, importancePill, dueLabel, personChip, progressBar, empty, formDialog, confirmDialog, toast, errorToast, userName } from '../ui.js';
import { instanceActions, instanceTasks } from '../services.js';
import { openFile } from '../files.js';
import { todayIST, fmt, fmtDateTime, diffDays, addDays, relDays, minDate, maxDate } from '../shared/dates.js';
import { isClosed } from '../shared/defaults.js';
import { describeRule } from '../shared/engine.js';
import { cycleInfo } from './cycles.js';

export async function render(el, params) {
  const inst = db.get('instances', params[0]);
  if (!inst) { mount(el, html`<div class="page">${empty('Cycle not found.', 'question')}</div>`); return; }
  const ob = db.get('obligations', inst.obligationId) || {};
  const today = todayIST();
  const x = cycleInfo(inst, today);
  const tasks = x.tasks;
  const manage = can.manage();
  const files = db.where('files', f => f.instanceId === inst.id && !f.deleted);
  const ackKeys = ['srn', 'arn', 'ackNo', 'challanNo', 'filingDate', 'amountPaid', 'meetingDate'];
  const cf = db.settings().customFields;
  const acks = tasks.flatMap(t => ackKeys.filter(k => t.fields?.[k]).map(k => ({ task: t.name, label: cf.find(f => f.key === k)?.label || k, value: k.endsWith('Date') ? fmt(t.fields[k]) : t.fields[k] })));
  const isEvent = ob.dueRule?.type === 'event';

  // summary sentence, e.g. "ROC FY25-26: 6 of 11 tasks done, AGM planned 30 Sep, AOC-4 due in 18 days"
  const bits = [`${x.done} of ${x.total} tasks done`];
  if (inst.eventName) bits.push(`${inst.eventName} ${inst.eventConfirmed ? (inst.eventDate <= today ? 'held' : 'scheduled') : 'planned'} ${fmt(inst.eventDate)}`);
  if (x.next) bits.push(`next: ${x.next.name} (${relDays(x.next.dueDate, today).toLowerCase()})`);

  // timeline geometry
  const dates = tasks.flatMap(t => [t.dueDate, (t.completedAt || '').slice(0, 10)]).concat([inst.dueDate, today]).filter(Boolean);
  const start = addDays(minDate(...dates), -5), end = addDays(maxDate(...dates), 5);
  const span = Math.max(1, diffDays(end, start));
  const pos = d => `${(diffDays(d, start) / span) * 100}%`;
  const ticks = [];
  for (let i = 0; i <= 6; i++) ticks.push(addDays(start, Math.round((span * i) / 6)));
  const barFor = t => {
    const depEnd = maxDate(...(t.deps || []).map(id => db.get('tasks', id)?.dueDate).filter(Boolean));
    const s0 = t.startedAt ? t.startedAt.slice(0, 10) : depEnd || addDays(t.dueDate, -Math.max(2, Math.ceil(Number(t.effort || 0) / 8) || 3));
    const e0 = t.completedAt ? t.completedAt.slice(0, 10) : t.dueDate;
    const a = minDate(s0, e0), b = maxDate(s0, e0);
    const cls = t.status === 'done' ? 'done' : t.status === 'na' ? 'na' : t.status === 'submitted' ? 'review' : t.dueDate < today ? 'over' : '';
    return html`<div class="g-bar ${cls}" style="left:${pos(a)};width:calc(${pos(addDays(b, 1))} - ${pos(a)})" title="${t.name}: ${fmt(a)} → ${fmt(b)} (${t.status})"></div>`;
  };
  const stages = [...new Set(tasks.map(t => t.stageName))];

  mount(el, html`<div class="page">
    <div class="crumbs"><a href="#/cycles">Compliance Tracker</a> › ${inst.regulator}</div>
    <div class="page-head">
      <div><div class="eyebrow">${inst.regulator} · ${inst.periodLabel}</div><h1>${inst.obligationName}</h1>
        <div class="sub">${bits.join(' · ')}</div>
        <div class="row mt16"><span class="badge tone-${x.status.tone}">${x.status.label}</span> ${importancePill(inst.importance)}
          <span class="muted small">Statutory due</span> ${dueLabel(inst.dueDate, inst.status === 'open' ? 'open' : 'done')}</div></div>
      <div class="actions">
        ${manage && isEvent && inst.status === 'open' ? html`<button class="btn primary" data-act="event">${icon('calendar-check')} ${inst.eventConfirmed ? 'Change' : 'Confirm'} ${inst.eventName || 'event'} date</button>` : ''}
        ${manage && inst.status === 'open' ? html`<button class="btn ghost" data-act="extend">${icon('calendar-plus')} Regulator extension</button>
          <button class="btn ghost" data-act="cancel">${icon('x-circle')} Cancel cycle</button>` : ''}
      </div>
    </div>

    ${ob.verified === false ? html`<div class="alert alert-warn mb16">${icon('warning')}<div>The due date rule for this obligation hasn't been verified yet (${describeRule(ob)}). Check it against the current rules.</div></div>` : ''}

    <div class="grid g4 mb16">
      <div class="card kpi"><span class="kpi-label">${icon('list-checks')} Progress</span><span class="kpi-val">${x.done}/${x.total}</span>${progressBar(x.done, x.total)}</div>
      <div class="card kpi ${inst.status === 'open' && inst.dueDate < today ? 'alert-k' : ''}"><span class="kpi-label">${icon('flag')} Statutory due</span><span class="kpi-val" style="font-size:22px">${fmt(inst.dueDate)}</span><span class="kpi-sub">${inst.status === 'open' ? relDays(inst.dueDate, today) : inst.status === 'completed' ? `Completed ${fmt(inst.completedAt)}` : 'Cancelled'}</span></div>
      <div class="card kpi"><span class="kpi-label">${icon('calendar')} ${inst.eventName || 'Period'}</span><span class="kpi-val" style="font-size:22px">${inst.eventName ? fmt(inst.eventDate) : inst.periodStart ? `${fmt(inst.periodStart, 'dm')} – ${fmt(inst.periodEnd, 'dm')}` : '—'}</span><span class="kpi-sub">${inst.eventName ? (inst.eventConfirmed ? 'Confirmed' : 'Planned – confirm when known') : inst.periodLabel}</span></div>
      <div class="card kpi ${x.overdueTasks ? 'alert-k' : ''}"><span class="kpi-label">${icon('warning-circle')} Overdue tasks</span><span class="kpi-val">${x.overdueTasks}</span><span class="kpi-sub">Penalty: ${ob.penalty || '—'}</span></div>
    </div>

    <div class="card mb16"><div class="card-head"><h3>${icon('chart-bar-horizontal')} Timeline</h3>
      <div class="legend"><span><i style="background:var(--ok)"></i>Done</span><span><i style="background:var(--blue-mid)"></i>Planned</span><span><i style="background:var(--amber)"></i>In review</span><span><i style="background:var(--err)"></i>Overdue</span></div></div>
      <div class="card-body flush table-wrap"><div class="gantt" style="min-width:640px">
        <div class="g-axis"><div></div><div class="ticks">${ticks.map(d => html`<span style="left:${pos(d)}">${fmt(d, 'dm')}</span>`)}</div></div>
        ${stages.map(sn => html`<div class="g-row g-stage"><div class="g-label">${sn}</div><div></div></div>
          ${tasks.filter(t => t.stageName === sn).map(t => html`<div class="g-row"><div class="g-label"><a href="#/task/${encodeURIComponent(t.id)}" title="${t.name}">${t.name}</a></div>
            <div class="g-track">${barFor(t)}
              <div class="g-line today" style="left:${pos(today)}"></div><div class="g-line due" style="left:${pos(inst.dueDate)}"></div></div></div>`)}`)}
        <div class="g-row"><div class="g-label muted small">Lines: <b style="color:var(--today-line)">today</b> · <b style="color:var(--err)">statutory due</b></div><div></div></div>
      </div></div></div>

    <div class="card mb16"><div class="card-head"><h3>${icon('list-checks')} Tasks</h3></div>
      <div class="card-body flush table-wrap"><table class="table responsive">
        <thead><tr><th>Task</th><th>Owner</th><th>Reviewer</th><th>Deadline</th><th>Status</th><th>Depends on</th></tr></thead>
        <tbody>${stages.map(sn => html`<tr><td colspan="6" class="muted small" style="background:var(--g50);font-weight:700;text-transform:uppercase;letter-spacing:1px">${sn}</td></tr>
          ${tasks.filter(t => t.stageName === sn).map(t => html`<tr class="click ${!isClosed(t) && t.dueDate < today ? 'overdue' : ''}" data-href="#/task/${encodeURIComponent(t.id)}">
            <td class="title"><a href="#/task/${encodeURIComponent(t.id)}">${t.name}</a></td>
            <td>${personChip(t.ownerId)}</td><td>${t.reviewerId ? personChip(t.reviewerId) : html`<span class="muted">—</span>`}</td>
            <td>${dueLabel(t.dueDate, t.status)}</td><td>${statusBadge(t.status)}</td>
            <td class="small muted">${(t.deps || []).map(id => db.get('tasks', id)?.name).filter(Boolean).join(', ') || '—'}</td></tr>`)}`)}
        </tbody></table></div></div>

    <div class="grid g2">
      <div class="card"><div class="card-head"><h3>${icon('receipt')} Filing proof</h3></div><div class="card-body">
        ${acks.length ? html`<table class="table"><tbody>${acks.map(a => html`<tr><td class="muted">${a.label}</td><td><b>${a.value}</b></td><td class="small muted">${a.task}</td></tr>`)}</tbody></table>` : html`<p class="muted">Acknowledgement numbers (SRN, ARN, challan…) appear here as tasks capture them.</p>`}
        ${files.length ? html`<h4 class="mt16 mb8">Documents</h4>${files.map(f => html`<div class="row small"><span>${icon(f.storage === 'link' ? 'link' : 'file')}</span><a href="#" data-open="${f.id}">${f.name}</a><span class="muted">${f.docName || ''}</span></div>`)}` : ''}
      </div></div>
      <div class="card"><div class="card-head"><h3>${icon('info')} Cycle details</h3></div><div class="card-body side-card"><dl>
        <dt>Due date rule</dt><dd>${describeRule(ob)}</dd>
        <dt>Original due</dt><dd>${fmt(inst.originalDueDate)}</dd>
        <dt>Template</dt><dd>${db.get('templates', inst.templateId)?.name || 'Default (no template)'}${inst.templateVersion ? ` · v${inst.templateVersion}` : ''}</dd>
        <dt>Created</dt><dd>${fmtDateTime(inst.createdAt)}</dd>
        ${inst.cancelledReason ? html`<dt>Cancelled</dt><dd>${inst.cancelledReason}</dd>` : ''}
        ${(inst.extensions || []).map(e => html`<dt>Extension</dt><dd>${fmt(e.from)} → <b>${fmt(e.to)}</b><br><small>${e.reason}${e.ref ? ` · Ref: ${e.ref}` : ''} · ${userName(e.by)}, ${fmtDateTime(e.at)}</small></dd>`)}
      </dl></div></div>
    </div>
  </div>`);

  const page = el.firstElementChild;
  on(page, 'click', 'tr[data-href]', (e, tr) => { if (!e.target.closest('a')) location.hash = tr.dataset.href; });
  on(page, 'click', '[data-open]', (e, a) => { e.preventDefault(); const f = db.get('files', a.dataset.open); if (f) openFile(f).catch(errorToast); });
  on(page, 'click', '[data-act=event]', async () => {
    const v = await formDialog(`${inst.eventName || 'Event'} date`, [
      { name: 'date', label: `${inst.eventName || 'Event'} date`, type: 'date', required: true, value: inst.eventDate || today },
      { name: 'reason', label: 'Note (optional)', type: 'text' },
    ], { intro: `The statutory due date (${describeRule(ob)}) and all open task deadlines will be recalculated.`, okLabel: 'Save & recalculate' });
    if (!v) return;
    try { const n = await instanceActions.setEventDate(db.get('instances', inst.id), v.date, v.reason); toast(`Saved. ${n} task deadline(s) moved.`); } catch (e) { errorToast(e); }
  });
  on(page, 'click', '[data-act=extend]', async () => {
    const v = await formDialog('Regulator extension', [
      { name: 'date', label: 'New statutory due date', type: 'date', required: true, value: addDays(inst.dueDate, 30), min: inst.dueDate },
      { name: 'ref', label: 'Circular / notification reference', required: true, placeholder: 'e.g. General Circular No. xx/2026' },
      { name: 'reason', label: 'Reason', type: 'textarea', required: true },
    ], { intro: 'All open task deadlines shift by the same number of days.', okLabel: 'Apply extension' });
    if (!v) return;
    try { await instanceActions.extend(db.get('instances', inst.id), v.date, v.reason, v.ref); toast('Extension applied'); } catch (e) { errorToast(e); }
  });
  on(page, 'click', '[data-act=cancel]', async () => {
    const v = await formDialog('Cancel this cycle', [{ name: 'reason', label: 'Reason', type: 'textarea', required: true }], { okLabel: 'Cancel cycle', intro: 'Open tasks will be marked N/A. This is recorded in the audit trail.' });
    if (!v) return;
    try { await instanceActions.cancel(db.get('instances', inst.id), v.reason); toast('Cycle cancelled'); } catch (e) { errorToast(e); }
  });
}
