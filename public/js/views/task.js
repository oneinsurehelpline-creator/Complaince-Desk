// Task detail: status workflow (maker-checker), checklist, required documents, filing fields, comments, history.
import { db } from '../data.js';
import {
  html, raw, mount, on, icon, me, has, can, statusBadge, importancePill, dueLabel, personChip, userName, avatar,
  empty, userOptions, formDialog, confirmDialog, toast, errorToast, esc, importanceInfo, $, isExternal,
} from '../ui.js';
import { taskActions, missingForClose, blockingDeps, taskFiles } from '../services.js';
import { openFile } from '../files.js';
import { fmt, fmtDateTime, todayIST, addDays, diffDays } from '../shared/dates.js';
import { isClosed } from '../shared/defaults.js';
import { effectiveRules } from '../shared/automation.js';

const drafts = {}; // unsaved field values per task (survive re-renders)

function offsetText(t) {
  const n = Number(t.offset || 0);
  const base = t.anchor === 'T' || !t.anchor ? 'T' : `"${db.get('tasks', t.anchor)?.name || 'task'}" done`;
  if (n === 0) return base === 'T' ? 'On T (statutory/event date)' : `When ${base}`;
  return `${Math.abs(n)} day${Math.abs(n) === 1 ? '' : 's'} ${n < 0 ? 'before' : 'after'} ${base}`;
}
function linkify(text) {
  const users = db.all('users');
  let s = esc(text);
  users.forEach(u => { s = s.split(esc(`@${u.name}`)).join(`<span class="mention">@${esc(u.name)}</span>`); });
  return raw(s);
}

export async function render(el, params) {
  const t = db.get('tasks', params[0]);
  if (!t) { mount(el, html`<div class="page">${empty('Task not found. It may have been removed.', 'question')}</div>`); return; }
  const inst = db.get('instances', t.instanceId) || {};
  const ob = db.get('obligations', t.obligationId) || {};
  const s = db.settings();
  const today = todayIST();
  const closed = isClosed(t);
  const canWork = can.work(t) && !can.readOnly();
  const canReview = can.review(t);
  const lead = has('lead', 'admin');
  const files = taskFiles(t.id);
  const missing = closed ? [] : missingForClose(t);
  const waiting = blockingDeps(t);
  const rules = effectiveRules(t, ob, s);
  const overdue = !closed && t.dueDate < today;
  const cf = s.customFields;
  const draft = drafts[t.id] || {};
  const fieldKeys = [...new Set([...(t.requiredFields || []), ...Object.keys(t.fields || {}).filter(k => t.fields[k] !== '')])];
  const comments = db.where('comments', c => c.taskId === t.id).sort((a, b) => a.at.localeCompare(b.at));
  const history = db.where('audit', a => a.entity === 'task' && a.entityId === t.id).sort((a, b) => b.at.localeCompare(a.at));
  const reminders = db.where('reminderLog', r => r.taskId === t.id && !r.marker).sort((a, b) => b.at.localeCompare(a.at));
  const deps = (t.deps || []).map(id => db.get('tasks', id)).filter(Boolean);
  const otherFiles = files.filter(f => !(t.requiredDocs || []).some(d => d.name === f.docName));

  // ---- action buttons
  const A = [];
  if (canWork && !closed) {
    if (t.status === 'not_started') A.push(html`<button class="btn ghost" data-act="start" ${waiting.length ? raw('disabled') : ''}>${icon('play')} Start</button>`);
    if (['not_started', 'in_progress'].includes(t.status)) {
      const review = t.reviewerId && t.reviewerId !== t.ownerId;
      A.push(html`<button class="btn primary" data-act="submit" ${waiting.length ? raw('disabled') : ''}>${icon(review ? 'paper-plane-tilt' : 'check')} ${review ? 'Submit for review' : 'Mark done'}</button>`);
      A.push(html`<button class="btn ghost" data-act="block">${icon('prohibit')} Blocked</button>`);
      A.push(html`<button class="btn ghost" data-act="na">${icon('minus-circle')} Not applicable</button>`);
    }
    if (t.status === 'blocked') A.push(html`<button class="btn primary" data-act="unblock">${icon('arrow-counter-clockwise')} Unblock</button>`);
  }
  if (t.status === 'submitted' && canReview) {
    A.push(html`<button class="btn ok" data-act="approve">${icon('seal-check')} Approve</button>`);
    A.push(html`<button class="btn ghost" data-act="reject">${icon('arrow-u-up-left')} Send back</button>`);
  }
  if (t.status === 'na_pending' && lead) {
    A.push(html`<button class="btn ok" data-act="approve-na">${icon('check')} Approve N/A</button>`);
    A.push(html`<button class="btn ghost" data-act="reject-na">${icon('x')} Reject N/A</button>`);
  }
  if (closed && lead) A.push(html`<button class="btn ghost" data-act="reopen">${icon('arrow-counter-clockwise')} Reopen</button>`);
  const B = [];
  if (lead && !closed) {
    B.push(html`<button class="btn ghost sm" data-act="reassign">${icon('user-switch')} Reassign</button>`);
    B.push(html`<button class="btn ghost sm" data-act="deadline">${icon('calendar-x')} Change deadline</button>`);
    B.push(html`<button class="btn ghost sm" data-act="reviewer">${icon('user-check')} Reviewer</button>`);
  }
  if (canWork && !closed && rules.allowSnooze && t.dueDate >= today) B.push(html`<button class="btn ghost sm" data-act="snooze">${icon('bell-slash')} Snooze reminders</button>`);

  mount(el, html`<div class="page">
    <div class="crumbs">${isExternal() ? html`<a href="#/my">My Tasks</a> › ${inst.obligationName} · ${inst.periodLabel}` : html`<a href="#/cycles">Compliance Tracker</a> › <a href="#/instance/${encodeURIComponent(inst.id || '')}">${inst.obligationName} · ${inst.periodLabel}</a>`} › ${t.stageName}</div>
    <div class="page-head">
      <div><h1>${t.name}</h1>
        <div class="row mt16">${statusBadge(t.status)} ${importancePill(t.importance)} ${dueLabel(t.dueDate, t.status)}
          ${t.manualDue ? html`<span class="tag" title="Deadline set manually">${icon('push-pin')} manual deadline</span>` : ''}
          ${t.snoozedUntil && t.snoozedUntil >= today ? html`<span class="tag">${icon('bell-slash')} snoozed to ${fmt(t.snoozedUntil)}</span>` : ''}</div>
      </div>
    </div>

    ${overdue || ['critical', 'high'].includes(t.importance) ? html`<div class="alert ${overdue ? 'alert-err' : 'alert-warn'} mb16">${icon(overdue ? 'warning-octagon' : 'warning')}
      <div class="penalty">${overdue ? html`<b>${diffDays(today, t.dueDate)} day(s) overdue.</b> ` : ''}At stake: ${ob.penalty || 'penalty not specified'}</div></div>` : ''}
    ${t.status === 'in_progress' && t.rejection ? html`<div class="alert alert-err mb16">${icon('arrow-u-up-left')}<div><b>Sent back by ${userName(t.rejection.by)}</b> on ${fmtDateTime(t.rejection.at)}:<br>${t.rejection.reason}</div></div>` : ''}
    ${t.status === 'blocked' ? html`<div class="alert alert-err mb16">${icon('prohibit')}<div><b>Blocked:</b> ${t.blockedReason}</div></div>` : ''}
    ${['na_pending', 'na'].includes(t.status) ? html`<div class="alert alert-info mb16">${icon('minus-circle')}<div><b>${t.status === 'na' ? 'Not applicable' : 'N/A requested (awaiting Team Lead approval)'}:</b> ${t.naReason}</div></div>` : ''}
    ${t.status === 'submitted' ? html`<div class="alert alert-info mb16">${icon('hourglass')}<div>Submitted ${fmtDateTime(t.submittedAt)}. Waiting for review by <b>${userName(t.reviewerId)}</b>.</div></div>` : ''}
    ${waiting.length && !closed ? html`<div class="alert alert-warn mb16">${icon('lock-simple')}<div>Can't start yet. Waiting on: ${waiting.map((d, i) => html`${i ? ', ' : ''}<a href="#/task/${encodeURIComponent(d.id)}">${d.name}</a> (${userName(d.ownerId)})`)}</div></div>` : ''}

    ${A.length || B.length ? html`<div class="card mb16"><div class="card-body status-bar">${A}<span class="spacer"></span>${B}</div></div>` : ''}

    <div class="task-layout">
      <div>
        ${missing.length && canWork ? html`<div class="card mb16"><div class="card-head"><h3>${icon('list-checks')} Before you can close this task</h3></div>
          <div class="card-body"><ul class="checklist">${missing.map(m => html`<li><span class="doc-miss">${icon('circle')}</span><span>${m}</span></li>`)}</ul></div></div>` : ''}

        ${t.description ? html`<div class="card mb16"><div class="card-head"><h3>${icon('info')} Instructions</h3></div><div class="card-body desc">${t.description}</div></div>` : ''}

        <div class="card mb16"><div class="card-head"><h3>${icon('check-square')} Checklist</h3>
          ${canWork && !closed ? html`<button class="btn ghost sm" data-act="add-check">${icon('plus')} Add item</button>` : ''}</div>
          <div class="card-body">${t.checklist?.length ? html`<ul class="checklist">${t.checklist.map((c, i) => html`
            <li class="${c.done ? 'done' : ''}"><input type="checkbox" data-check="${i}" ${c.done ? raw('checked') : ''} ${canWork && !closed ? '' : raw('disabled')} aria-label="${c.text}">
              <span>${c.text}${c.mandatory ? html` <small class="muted">(required)</small>` : ''}</span></li>`)}</ul>` : html`<p class="muted">No checklist items.</p>`}</div></div>

        <div class="card mb16"><div class="card-head"><h3>${icon('paperclip')} Documents & proof</h3>
          ${canWork ? html`<div class="row"><button class="btn ghost sm" data-up="">${icon('upload-simple')} Upload file</button><button class="btn ghost sm" data-link="">${icon('link')} Add link</button></div>` : ''}</div>
          <div class="card-body">
            ${(t.requiredDocs || []).map(d => {
              const fs = files.filter(f => f.docName === d.name);
              return html`<div class="doc-row"><span class="${fs.length ? 'doc-ok' : 'doc-miss'}">${icon(fs.length ? 'check-circle' : 'circle-dashed')}</span>
                <div style="flex:1;min-width:0"><b>${d.name}</b> <small class="muted">required</small>
                  ${fs.map(f => fileLine(f, lead))}</div>
                ${canWork ? html`<button class="btn ghost sm" data-up="${d.name}">${icon('upload-simple')} Upload</button><button class="btn ghost sm" data-link="${d.name}">${icon('link')}</button>` : ''}</div>`;
            })}
            ${otherFiles.length ? html`<div class="doc-row"><span>${icon('files')}</span><div style="flex:1;min-width:0"><b>Other files</b>${otherFiles.map(f => fileLine(f, lead))}</div></div>` : ''}
            ${!(t.requiredDocs || []).length && !otherFiles.length ? html`<p class="muted">No documents yet.</p>` : ''}
            <input type="file" hidden data-file>
          </div></div>

        <div class="card mb16"><div class="card-head"><h3>${icon('identification-card')} Filing details</h3>
          ${canWork ? html`<select class="sm" data-addfield style="width:auto"><option value="">+ Add field</option>${cf.filter(f => !fieldKeys.includes(f.key)).map(f => html`<option value="${f.key}">${f.label}</option>`)}</select>` : ''}</div>
          <div class="card-body">${fieldKeys.length || draft.__extra?.length ? html`<form class="form" data-fields><div class="fld-row">
            ${[...fieldKeys, ...(draft.__extra || [])].map(k => {
              const f = cf.find(x => x.key === k) || { key: k, label: k, type: 'text' };
              const val = draft[k] ?? t.fields?.[k] ?? '';
              const req = (t.requiredFields || []).includes(k);
              return html`<label class="fld"><span>${f.label}${req ? html`<em>*</em>` : ''}</span>
                <input name="${k}" type="${f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text'}" value="${val}" ${canWork ? '' : raw('readonly')} step="any"></label>`;
            })}</div>
            ${canWork ? html`<div><button class="btn primary sm">${icon('floppy-disk')} Save details</button></div>` : ''}</form>` : html`<p class="muted">No filing fields required. Use "Add field" to record an SRN, ARN, challan etc.</p>`}</div></div>

        <div class="card mb16"><div class="card-head"><h3>${icon('chats')} Comments</h3></div>
          <div class="card-body">
            ${comments.length ? comments.map(c => html`<div class="comment">${avatar(c.userId, 'sm')}<div class="body"><b>${userName(c.userId)}</b> <small class="muted">${fmtDateTime(c.at)}</small><p>${linkify(c.text)}</p></div></div>`) : html`<p class="muted">No comments yet.</p>`}
            ${can.comment() ? html`<form class="form mt16" data-comment>
              <textarea name="text" rows="2" placeholder="Write a comment. Type @ and a name to mention someone, e.g. @${userName(t.reviewerId || t.ownerId)}" required></textarea>
              <div class="row"><button class="btn primary sm">${icon('paper-plane-right')} Post</button>
                <select data-mention style="width:auto" class="sm"><option value="">@ Mention…</option>${db.all('users').filter(u => u.active !== false).map(u => html`<option value="${u.name}">${u.name}</option>`)}</select></div>
            </form>` : ''}
          </div></div>
      </div>

      <aside>
        <div class="card side-card mb16"><div class="card-body"><dl>
          <dt>Obligation</dt><dd><b>${ob.name || inst.obligationName}</b></dd>
          <dt>Regulator</dt><dd>${ob.regulator || inst.regulator || '—'}</dd>
          <dt>Cycle</dt><dd>${isExternal() ? inst.periodLabel : html`<a href="#/instance/${encodeURIComponent(inst.id || '')}">${inst.periodLabel}</a>`}</dd>
          <dt>Statutory due</dt><dd>${fmt(inst.dueDate)}${inst.extensions?.length ? html` <span class="tag">extended</span>` : ''}</dd>
          ${inst.eventName ? html`<dt>${inst.eventName}</dt><dd>${fmt(inst.eventDate)} ${inst.eventConfirmed ? '' : html`<span class="tag">planned</span>`}</dd>` : ''}
          <dt>Stage</dt><dd>${t.stageName}</dd>
          <dt>Owner</dt><dd>${personChip(t.ownerId)}</dd>
          <dt>Reviewer</dt><dd>${t.reviewerId ? personChip(t.reviewerId) : html`<span class="muted">None (no maker-checker)</span>`}</dd>
          <dt>Deadline rule</dt><dd>${offsetText(t)}</dd>
          ${deps.length ? html`<dt>Depends on</dt><dd>${deps.map(d => html`<div><a href="#/task/${encodeURIComponent(d.id)}">${d.name}</a> ${statusBadge(d.status)}</div>`)}</dd>` : ''}
          <dt>Penalty</dt><dd>${ob.penalty || '—'}</dd>
          <dt>Reminders</dt><dd>${rules.reminders.map(n => (n === 0 ? 'due day' : `T−${n}`)).join(', ')}${rules.allowSnooze ? '' : html`<br><small class="muted">Snooze not allowed (${importanceInfo(t.importance).label})</small>`}</dd>
          ${t.effort ? html`<dt>Effort</dt><dd>${t.effort} h</dd>` : ''}
          ${t.startedAt ? html`<dt>Started</dt><dd>${fmtDateTime(t.startedAt)}</dd>` : ''}
          ${t.submittedAt ? html`<dt>Submitted</dt><dd>${fmtDateTime(t.submittedAt)}</dd>` : ''}
          ${t.completedAt ? html`<dt>Closed</dt><dd>${fmtDateTime(t.completedAt)}${t.submittedAt && t.submittedAt.slice(0, 10) > t.dueDate ? html` <span class="badge tone-red">late</span>` : ''}</dd>` : ''}
          ${ob.lawRef ? html`<dt>Reference</dt><dd>${ob.lawRef}${ob.link ? html` <a href="${ob.link}" target="_blank" rel="noopener">${icon('arrow-square-out')}</a>` : ''}</dd>` : ''}
        </dl></div></div>

        <div class="card mb16"><div class="card-head"><h3>${icon('clock-counter-clockwise')} History</h3></div><div class="card-body">
          ${history.length ? html`<ul class="history">${history.slice(0, 30).map(h => html`<li>${h.summary}${h.reason ? html`<br><i>Reason: ${h.reason}</i>` : ''}<small>${h.userName} · ${fmtDateTime(h.at)}</small></li>`)}</ul>` : html`<p class="muted">No changes yet.</p>`}
        </div></div>

        <div class="card"><div class="card-head"><h3>${icon('bell-ringing')} Reminders sent</h3></div><div class="card-body">
          ${reminders.length ? html`<ul class="history">${reminders.slice(0, 20).map(r => html`<li>${r.kind} → ${userName(r.userId)} (${r.channel})<small>${fmtDateTime(r.at)}</small></li>`)}</ul>` : html`<p class="muted">None yet.</p>`}
        </div></div>
      </aside>
    </div>
  </div>`);

  const page = el.firstElementChild;
  const run = async (fn, ok) => { try { await fn(); if (ok) toast(ok); } catch (e) { errorToast(e); } };
  const fresh = () => db.get('tasks', t.id);

  on(page, 'click', '[data-act=start]', () => run(() => taskActions.start(fresh()), 'Task started'));
  on(page, 'click', '[data-act=submit]', () => run(async () => {
    const pendingDraft = Object.keys(drafts[t.id] || {}).filter(k => k !== '__extra');
    if (pendingDraft.length) await saveFieldsFrom(page, t);
    await taskActions.submit(fresh());
  }, t.reviewerId && t.reviewerId !== t.ownerId ? `Sent to ${userName(t.reviewerId)} for review` : 'Task completed'));
  on(page, 'click', '[data-act=approve]', () => run(() => taskActions.approve(fresh()), 'Approved'));
  on(page, 'click', '[data-act=unblock]', () => run(() => taskActions.unblock(fresh()), 'Unblocked'));
  on(page, 'click', '[data-act=approve-na]', () => run(() => taskActions.approveNA(fresh()), 'Marked N/A'));
  const withReason = (title, okLabel, fn, ok, required = true) => async () => {
    const v = await formDialog(title, [{ name: 'reason', label: 'Reason', type: 'textarea', required }], { okLabel });
    if (v) run(() => fn(v.reason), ok);
  };
  on(page, 'click', '[data-act=reject]', withReason('Send back to maker', 'Send back', r => taskActions.reject(fresh(), r), 'Sent back'));
  on(page, 'click', '[data-act=block]', withReason('Mark as blocked', 'Mark blocked', r => taskActions.block(fresh(), r), 'Marked blocked; Team Lead notified'));
  on(page, 'click', '[data-act=na]', withReason('Not applicable for this cycle', lead ? 'Mark N/A' : 'Request approval', r => taskActions.requestNA(fresh(), r), lead ? 'Marked N/A' : 'Sent to Team Lead for approval'));
  on(page, 'click', '[data-act=reject-na]', withReason('Reject N/A request', 'Reject', r => taskActions.rejectNA(fresh(), r), 'N/A rejected'));
  on(page, 'click', '[data-act=reopen]', withReason('Reopen task', 'Reopen', r => taskActions.reopen(fresh(), r), 'Reopened'));
  on(page, 'click', '[data-act=reassign]', async () => {
    const v = await formDialog('Reassign task', [
      { name: 'userId', label: 'New owner', type: 'select', required: true, options: userOptions(t.ownerId, { filter: u => !u.roles?.every(r => r === 'viewer') }) },
      { name: 'reason', label: 'Reason', type: 'textarea', required: true },
    ], { okLabel: 'Reassign' });
    if (v) run(() => taskActions.reassign(fresh(), v.userId, v.reason), `Reassigned to ${userName(v.userId)}`);
  });
  on(page, 'click', '[data-act=reviewer]', async () => {
    const v = await formDialog('Change reviewer', [{ name: 'userId', label: 'Reviewer (checker)', type: 'select', options: userOptions(t.reviewerId, { blank: 'No reviewer (no maker-checker)', filter: u => u.roles?.some(r => ['reviewer', 'lead', 'admin'].includes(r)) }) }]);
    if (v) run(() => taskActions.setReviewer(fresh(), v.userId), 'Reviewer updated');
  });
  on(page, 'click', '[data-act=deadline]', async () => {
    const v = await formDialog('Change deadline', [
      { name: 'date', label: 'New deadline', type: 'date', required: true, value: t.dueDate },
      { name: 'reason', label: 'Reason (kept in audit trail)', type: 'textarea', required: true },
    ], { intro: 'Tasks anchored to this one will move too.' });
    if (v) run(() => taskActions.changeDeadline(fresh(), v.date, v.reason), 'Deadline changed');
  });
  on(page, 'click', '[data-act=snooze]', async () => {
    const v = await formDialog('Snooze reminders', [{ name: 'until', label: 'No reminders until', type: 'date', required: true, value: addDays(today, 2), min: today }], { intro: 'Escalations still go out if the task becomes overdue.' });
    if (v) run(() => taskActions.snooze(fresh(), v.until > t.dueDate ? t.dueDate : v.until), 'Reminders snoozed');
  });
  on(page, 'change', '[data-check]', (e, cb) => run(() => taskActions.toggleCheck(fresh(), Number(cb.dataset.check))));
  on(page, 'click', '[data-act=add-check]', async () => {
    const v = await formDialog('Add checklist item', [{ name: 'text', label: 'Item', required: true }]);
    if (v) run(() => taskActions.addCheck(fresh(), v.text));
  });

  // files
  const fileInput = $('[data-file]', page);
  let docFor = '';
  on(page, 'click', '[data-up]', (e, b) => { docFor = b.dataset.up; fileInput.value = ''; fileInput.click(); });
  fileInput.addEventListener('change', () => {
    const f = fileInput.files[0];
    if (f) run(() => taskActions.upload(fresh(), f, docFor), `Uploaded ${f.name}`);
  });
  on(page, 'click', '[data-link]', async (e, b) => {
    const v = await formDialog('Add a link (e.g. Google Drive)', [
      { name: 'name', label: 'Name', required: true, value: b.dataset.link || '' },
      { name: 'url', label: 'URL', type: 'url', required: true, placeholder: 'https://drive.google.com/…' },
    ]);
    if (v) run(() => taskActions.addLink(fresh(), v.name, v.url, b.dataset.link), 'Link added');
  });
  on(page, 'click', '[data-open]', (e, b) => { e.preventDefault(); const f = db.get('files', b.dataset.open); if (f) openFile(f).catch(errorToast); });
  on(page, 'click', '[data-rmfile]', async (e, b) => {
    const f = db.get('files', b.dataset.rmfile);
    const v = await formDialog('Remove file', [{ name: 'reason', label: 'Reason', required: true }], { okLabel: 'Remove', intro: 'Files are never hard-deleted. Admins can still see removed files in the audit trail.' });
    if (v) run(() => taskActions.removeFile(f, v.reason), 'File removed');
  });

  // fields
  const form = $('[data-fields]', page);
  if (form) {
    form.addEventListener('input', e => { if (e.target.name) { drafts[t.id] = { ...(drafts[t.id] || {}), [e.target.name]: e.target.value }; } });
    form.addEventListener('submit', e => { e.preventDefault(); run(() => saveFieldsFrom(page, t), 'Details saved'); });
  }
  on(page, 'change', '[data-addfield]', (e, s2) => {
    if (!s2.value) return;
    drafts[t.id] = { ...(drafts[t.id] || {}), __extra: [...((drafts[t.id] || {}).__extra || []), s2.value] };
    render(el, params);
  });

  // comments
  on(page, 'change', '[data-mention]', (e, s2) => {
    const ta = $('[data-comment] textarea', page);
    if (s2.value) { ta.value = `${ta.value}${ta.value && !ta.value.endsWith(' ') ? ' ' : ''}@${s2.value} `; ta.focus(); s2.value = ''; }
  });
  on(page, 'submit', '[data-comment]', (e, f) => {
    e.preventDefault();
    const text = f.text.value.trim();
    if (text) run(() => taskActions.comment(fresh(), text), 'Comment posted');
  });
}

async function saveFieldsFrom(page, t) {
  const form = page.querySelector('[data-fields]');
  if (!form) return;
  const vals = {};
  new FormData(form).forEach((v, k) => { vals[k] = String(v).trim(); });
  delete drafts[t.id];
  await taskActions.saveFields(db.get('tasks', t.id), vals);
}

function fileLine(f, lead) {
  return html`<div class="row small"><span>${icon(f.storage === 'link' ? 'link' : 'file')}</span>
    <a href="#" data-open="${f.id}">${f.name}</a>
    <span class="muted">${userName(f.uploadedBy)} · ${fmtDateTime(f.at)}</span>
    ${lead ? html`<button class="link danger small" data-rmfile="${f.id}" title="Remove (soft delete)">${icon('trash')}</button>` : ''}</div>`;
}
