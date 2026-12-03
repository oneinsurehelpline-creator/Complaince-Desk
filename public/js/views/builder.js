// Process Flow Builder (#/template/ID): stages → tasks → checklist, relative deadlines, dependencies,
// drag-and-drop ordering and a live timeline preview. Works on a draft; Save bumps the version.
import { db } from '../data.js';
import {
  html, raw, mount, on, icon, esc, can, toast, errorToast, openModal, confirmDialog, field, readForm,
  options, userOptions, userName, importancePill, empty, fmt,
} from '../ui.js';
import { computeTaskDates } from '../shared/engine.js';
import { makeCalendar, todayIST, addDays, diffDays, isValidDate } from '../shared/dates.js';
import { audit } from '../services.js';
import { STEP_EVENTS, STEP_RECIPIENTS, stepEventKinds } from '../shared/automation.js';

const drafts = {};   // id -> { tpl, dirty }
const sampleT = {};  // id -> 'YYYY-MM-DD'
let dragging = null; // { type:'task'|'stage', id }

const clone = o => JSON.parse(JSON.stringify(o));
const allTasks = tpl => tpl.stages.flatMap(s => s.tasks.map(t => ({ ...t, stageId: s.id, stageName: s.name })));
/** Step-by-step mode: every step depends on the one before it, in the order shown. */
function chain(tpl) {
  if (!tpl.sequential) return;
  const ts = tpl.stages.flatMap(s => s.tasks);
  ts.forEach((t, i) => { t.deps = i ? [ts[i - 1].id] : []; });
}
const findTask = (tpl, id) => { for (const s of tpl.stages) { const i = s.tasks.findIndex(t => t.id === id); if (i >= 0) return { stage: s, idx: i, task: s.tasks[i] }; } return null; };

function offsetLabel(t, tpl) {
  const o = Number(t.offset || 0);
  if (!t.anchor || t.anchor === 'T') return o === 0 ? 'T' : o < 0 ? `T−${-o}` : `T+${o}`;
  const ref = findTask(tpl, t.anchor)?.task;
  return `${o >= 0 ? '+' : '−'}${Math.abs(o)}d after “${ref ? ref.name : '?'}”`;
}

/** Cycle check across dependencies and task anchors. Returns the cycle path names or null. */
function findCycle(tasks) {
  const edges = Object.fromEntries(tasks.map(t => [t.id, [...(t.deps || []), ...(t.anchor && t.anchor !== 'T' ? [t.anchor] : [])]]));
  const name = id => tasks.find(t => t.id === id)?.name || id;
  const color = {};
  let found = null;
  const visit = (id, path) => {
    if (found) return;
    color[id] = 1;
    for (const n of edges[id] || []) {
      if (!edges[n]) continue;
      if (color[n] === 1) { found = [...path.slice(path.indexOf(n)), n].map(name); return; }
      if (!color[n]) visit(n, [...path, n]);
    }
    color[id] = 2;
  };
  for (const t of tasks) if (!color[t.id]) visit(t.id, [t.id]);
  return found;
}

function defaultSampleT(id) {
  const obIds = new Set(db.where('obligations', o => o.templateId === id).map(o => o.id));
  const today = todayIST();
  const cands = db.where('instances', i => obIds.has(i.obligationId) && i.status === 'open').map(i => i.eventDate || i.dueDate).filter(d => d && d >= today).sort();
  return cands[0] || addDays(today, 30);
}

function getDraft(id) {
  const saved = db.get('templates', id);
  if (!saved) return null;
  if (!drafts[id] || !drafts[id].dirty) drafts[id] = { tpl: clone(saved), dirty: false };
  const tpl = drafts[id].tpl;
  tpl.stages = tpl.stages || [];
  tpl.stages.forEach(s => { s.tasks = s.tasks || []; });
  return drafts[id];
}

// ------------------------------------------------------------------ render
export async function render(el, params, opts = {}) {
  const id = params[0];
  const d = getDraft(id);
  if (!d) { mount(el, html`<div class="page">${empty('Template not found.', 'flow-arrow')}<p class="center"><a href="#/templates">Back to templates</a></p></div>`); return; }
  const tpl = d.tpl;
  const manage = can.manage();
  if (!sampleT[id]) sampleT[id] = defaultSampleT(id);
  const used = db.where('obligations', o => o.templateId === id);
  const nTasks = allTasks(tpl).length;

  mount(el, html`<div class="page builder">
    <div class="crumbs"><a href="#/templates">Process Templates</a> / ${tpl.name}</div>
    <div class="page-head">
      <div><div class="eyebrow">Process Flow Builder</div><h1>${tpl.name}</h1>
        <div class="sub">v${db.get('templates', id)?.version || 1} · ${tpl.stages.length} stage${tpl.stages.length === 1 ? '' : 's'} · ${nTasks} task${nTasks === 1 ? '' : 's'}
          <span class="badge tone-amber" data-dirty ${d.dirty ? '' : raw('hidden')}>Unsaved changes</span></div></div>
      ${manage ? html`<div class="actions">
        <button class="btn ghost" data-act="discard" ${d.dirty ? '' : raw('disabled')}>${icon('arrow-counter-clockwise')} Discard</button>
        <button class="btn primary" data-act="save" ${d.dirty ? '' : raw('disabled')}>${icon('floppy-disk')} Save as v${(db.get('templates', id)?.version || 0) + 1}</button>
      </div>` : ''}
    </div>
    ${manage ? html`<p class="small muted" style="margin-top:-16px;margin-bottom:16px">${icon('info')} Edits apply to future cycles. Running cycles keep their tasks.</p>` : ''}

    <div class="grid g-2-1">
      <div>
        <div class="card mb16"><div class="card-body form">
          ${manage ? html`
            ${field({ name: 'tplName', label: 'Template name', value: tpl.name, required: true })}
            ${field({ name: 'tplDesc', label: 'Description / what T means', type: 'textarea', rows: 2, value: tpl.description || '' })}
            <label class="check seq-toggle"><input type="checkbox" data-seq ${tpl.sequential ? raw('checked') : ''}>
              <span><b>Step-by-step</b> – each step starts only after the previous one is done, in the order shown. Dependencies are set for you.</span></label>`
          : html`<p class="desc">${tpl.description || ''}</p>${tpl.sequential ? html`<span class="tag">${icon('steps')} Step-by-step</span>` : ''}`}
        </div></div>

        ${tpl.stages.map((s, si) => html`<section class="stage" data-stage="${s.id}">
          <div class="stage-head">
            ${manage ? html`<span class="drag-handle" draggable="true" data-drag-stage="${s.id}" title="Drag to reorder stage">${icon('dots-six-vertical')}</span>` : ''}
            <span class="tag">Stage ${si + 1}</span>
            ${manage ? html`<input value="${s.name}" data-stage-name="${s.id}" aria-label="Stage name">` : html`<h3>${s.name}</h3>`}
            <span class="spacer"></span>
            ${manage ? html`
              <button class="icon-btn sm" data-act="stage-up" title="Move stage up" ${si === 0 ? raw('disabled') : ''}>${icon('arrow-up')}</button>
              <button class="icon-btn sm" data-act="stage-down" title="Move stage down" ${si === tpl.stages.length - 1 ? raw('disabled') : ''}>${icon('arrow-down')}</button>
              <button class="icon-btn sm" data-act="stage-del" title="Delete stage">${icon('trash')}</button>` : ''}
          </div>
          <div class="stage-tasks" data-stage-tasks="${s.id}">
            ${s.tasks.length ? s.tasks.map((t, ti) => taskCard(t, tpl, manage, ti, s.tasks.length)) : html`<p class="small muted pad">No tasks yet${manage ? ' – add one or drag a task here.' : '.'}</p>`}
            ${manage ? html`<button class="btn sm ghost" data-act="task-add">${icon('plus')} Add task</button>` : ''}
          </div>
        </section>`)}
        ${manage ? html`<button class="btn ghost" data-act="stage-add">${icon('plus')} Add stage</button>` : ''}
      </div>

      <div>
        ${previewCard(tpl, id)}
        <div class="card mt16"><div class="card-head"><h3>Used by</h3></div><div class="card-body">
          ${used.length ? html`<ul class="history">${used.map(o => html`<li><b>${o.name}</b><small>${o.regulator}${o.active === false ? ' · inactive' : ''}</small></li>`)}</ul>`
            : html`<p class="small muted">No obligation uses this template yet. Link it from Obligations.</p>`}
        </div></div>
      </div>
    </div>
  </div>`);

  const page = el.firstElementChild;
  const repaint = () => render(el, params, { refresh: true });
  const touch = (paint = true) => { d.dirty = true; chain(tpl); if (paint) repaint(); else markDirty(page); };

  on(page, 'change', '[data-sample-t]', (e, t) => { if (isValidDate(t.value)) { sampleT[id] = t.value; repaint(); } });
  if (!manage) return;

  on(page, 'input', '[name=tplName]', (e, t) => { tpl.name = t.value; touch(false); });
  on(page, 'change', '[data-seq]', (e, t) => { tpl.sequential = t.checked; touch(); if (t.checked) toast('Step-by-step on: each step now waits for the one before it'); });
  on(page, 'input', '[name=tplDesc]', (e, t) => { tpl.description = t.value; touch(false); });
  on(page, 'input', '[data-stage-name]', (e, t) => { tpl.stages.find(s => s.id === t.dataset.stageName).name = t.value; touch(false); });

  on(page, 'click', '[data-act=save]', () => save(id, d).catch(errorToast));
  on(page, 'click', '[data-act=discard]', async () => {
    if (!(await confirmDialog('Discard changes', 'Throw away all unsaved changes to this template?', { okLabel: 'Discard', danger: true }))) return;
    d.dirty = false; repaint();
  });
  on(page, 'click', '[data-act=stage-add]', () => { tpl.stages.push({ id: db.newId('s'), name: `Stage ${tpl.stages.length + 1}`, tasks: [] }); touch(); });
  on(page, 'click', '[data-act=stage-up],[data-act=stage-down]', (e, b) => {
    const i = tpl.stages.findIndex(s => s.id === b.closest('[data-stage]').dataset.stage);
    const j = b.dataset.act === 'stage-up' ? i - 1 : i + 1;
    if (j < 0 || j >= tpl.stages.length) return;
    [tpl.stages[i], tpl.stages[j]] = [tpl.stages[j], tpl.stages[i]]; touch();
  });
  on(page, 'click', '[data-act=stage-del]', async (e, b) => {
    const s = tpl.stages.find(x => x.id === b.closest('[data-stage]').dataset.stage);
    if (s.tasks.length && !(await confirmDialog('Delete stage', `Delete "${s.name}" and its ${s.tasks.length} task(s)?`, { okLabel: 'Delete', danger: true }))) return;
    s.tasks.slice().forEach(t => removeTask(tpl, t.id));
    tpl.stages = tpl.stages.filter(x => x.id !== s.id); touch();
  });
  on(page, 'click', '[data-act=task-add]', (e, b) => {
    const sid = b.closest('[data-stage]').dataset.stage;
    editTask(tpl, null, sid, () => touch());
  });
  on(page, 'click', '.tpl-task', (e, card) => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    const tid = card.dataset.task;
    if (act === 'task-del') {
      const t = findTask(tpl, tid).task;
      const dependents = allTasks(tpl).filter(x => x.deps?.includes(tid) || x.anchor === tid);
      confirmDialog('Delete task', `Delete "${t.name}"?${dependents.length ? ` ${dependents.length} task(s) depend on it – their dependency is removed and date anchors reset to T.` : ''}`, { okLabel: 'Delete', danger: true })
        .then(ok => { if (ok) { removeTask(tpl, tid); touch(); } });
      return;
    }
    if (act === 'task-up' || act === 'task-down') {
      const f = findTask(tpl, tid);
      const j = act === 'task-up' ? f.idx - 1 : f.idx + 1;
      if (j >= 0 && j < f.stage.tasks.length) { [f.stage.tasks[f.idx], f.stage.tasks[j]] = [f.stage.tasks[j], f.stage.tasks[f.idx]]; touch(); }
      else {
        // move across stage boundary
        const si = tpl.stages.indexOf(f.stage);
        const target = tpl.stages[act === 'task-up' ? si - 1 : si + 1];
        if (target) { f.stage.tasks.splice(f.idx, 1); act === 'task-up' ? target.tasks.push(f.task) : target.tasks.unshift(f.task); touch(); }
      }
      return;
    }
    if (e.target.closest('.drag-handle')) return;
    editTask(tpl, tid, null, () => touch());
  });

  // ---------------- drag & drop
  const clear = () => page.querySelectorAll('.drop-before,.drop-after,.drop-into,.dragging').forEach(x => x.classList.remove('drop-before', 'drop-after', 'drop-into', 'dragging'));
  page.addEventListener('dragstart', e => {
    const tEl = e.target.closest?.('[data-task]');
    const sEl = e.target.closest?.('[data-drag-stage]');
    if (sEl) { dragging = { type: 'stage', id: sEl.dataset.dragStage }; page.querySelector(`[data-stage="${CSS.escape(dragging.id)}"]`)?.classList.add('dragging'); }
    else if (tEl) { dragging = { type: 'task', id: tEl.dataset.task }; tEl.classList.add('dragging'); }
    else return;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', dragging.id);
  });
  page.addEventListener('dragend', () => { dragging = null; clear(); });
  const target = e => {
    if (!dragging) return null;
    if (dragging.type === 'task') {
      const card = e.target.closest('[data-task]');
      if (card && card.dataset.task !== dragging.id) {
        const r = card.getBoundingClientRect();
        return { el: card, kind: e.clientY < r.top + r.height / 2 ? 'before' : 'after', task: card.dataset.task };
      }
      const zone = e.target.closest('[data-stage]');
      if (zone) return { el: zone.querySelector('[data-stage-tasks]'), kind: 'into', stage: zone.dataset.stage };
      return null;
    }
    const st = e.target.closest('[data-stage]');
    if (!st || st.dataset.stage === dragging.id) return null;
    const r = st.getBoundingClientRect();
    return { el: st, kind: e.clientY < r.top + r.height / 2 ? 'before' : 'after', stage: st.dataset.stage };
  };
  page.addEventListener('dragover', e => {
    const t = target(e);
    if (!t) return;
    e.preventDefault();
    page.querySelectorAll('.drop-before,.drop-after,.drop-into').forEach(x => x.classList.remove('drop-before', 'drop-after', 'drop-into'));
    t.el.classList.add(`drop-${t.kind}`);
  });
  page.addEventListener('drop', e => {
    const t = target(e);
    if (!t) return;
    e.preventDefault();
    if (dragging.type === 'task') {
      const src = findTask(tpl, dragging.id);
      if (!src) return;
      src.stage.tasks.splice(src.idx, 1);
      if (t.kind === 'into') tpl.stages.find(s => s.id === t.stage).tasks.push(src.task);
      else {
        const dst = findTask(tpl, t.task);
        dst.stage.tasks.splice(t.kind === 'before' ? dst.idx : dst.idx + 1, 0, src.task);
      }
    } else {
      const i = tpl.stages.findIndex(s => s.id === dragging.id);
      const [s] = tpl.stages.splice(i, 1);
      const j = tpl.stages.findIndex(x => x.id === t.stage);
      tpl.stages.splice(t.kind === 'before' ? j : j + 1, 0, s);
    }
    dragging = null; touch();
  });
}

function markDirty(page) {
  page.querySelector('[data-dirty]')?.removeAttribute('hidden');
  page.querySelectorAll('[data-act=save],[data-act=discard]').forEach(b => { b.disabled = false; });
}

function taskCard(t, tpl, manage, ti, n) {
  const s = db.settings();
  const ownerTxt = t.owner?.type === 'user' ? userName(t.owner.id) : 'Obligation owner';
  const revTxt = t.reviewer?.type === 'user' ? userName(t.reviewer.id) : t.reviewer?.type === 'obligationReviewer' ? 'Obligation reviewer' : null;
  const deps = (t.deps || []).map(id => findTask(tpl, id)?.task?.name).filter(Boolean);
  const stepNo = tpl.stages.flatMap(x => x.tasks).findIndex(x => x.id === t.id) + 1;
  const nf = t.notify;
  const nfTitle = nf ? STEP_EVENTS.map(ev => { const k = stepEventKinds(t, ev.key); return k.length ? `${ev.label}: ${k.map(x => STEP_RECIPIENTS.find(r => r.key === x)?.label).join(', ')}` : null; }).filter(Boolean).join('\n') : '';
  return html`<div class="tpl-task" data-task="${t.id}" ${manage ? raw('draggable="true"') : ''}>
    ${manage ? html`<span class="drag-handle" title="Drag to reorder">${icon('dots-six-vertical')}</span>` : html`<span>${icon('check-square')}</span>`}
    <div style="min-width:0">
      <b><span class="step-no">${stepNo}</span>${t.name}</b>
      <div class="meta">
        <span class="offset">${offsetLabel(t, tpl)}</span>
        <span class="tag">${icon('user')} ${ownerTxt}</span>
        ${revTxt ? html`<span class="tag">${icon('seal-check')} ${revTxt}</span>` : ''}
        ${deps.length ? html`<span class="tag" title="${deps.join(', ')}">${icon('git-branch')} after ${deps.length}</span>` : ''}
        ${t.checklist?.length ? html`<span class="tag">${icon('list-checks')} ${t.checklist.length}</span>` : ''}
        ${t.requiredDocs?.length ? html`<span class="tag">${icon('file-text')} ${t.requiredDocs.length} doc${t.requiredDocs.length > 1 ? 's' : ''}</span>` : ''}
        ${t.requiredFields?.length ? html`<span class="tag" title="${t.requiredFields.map(k => s.customFields.find(f => f.key === k)?.label || k).join(', ')}">${icon('textbox')} ${t.requiredFields.length}</span>` : ''}
        ${t.importance ? importancePill(t.importance) : ''}
        ${t.effort ? html`<span class="tag">${icon('clock')} ${t.effort}h</span>` : ''}
        ${nf ? html`<span class="tag" title="${nfTitle}">${icon('bell-ringing')} Custom alerts${nf.email === false ? ' · no email' : ''}${nf.push === false ? ' · no push' : ''}${nf.watchers?.length ? ` · ${nf.watchers.length} watcher${nf.watchers.length > 1 ? 's' : ''}` : ''}</span>` : ''}
      </div>
    </div>
    ${manage ? html`<div class="nowrap">
      <button class="icon-btn sm" data-act="task-up" title="Move up">${icon('arrow-up')}</button>
      <button class="icon-btn sm" data-act="task-down" title="Move down">${icon('arrow-down')}</button>
      <button class="icon-btn sm" data-act="task-del" title="Delete">${icon('trash')}</button></div>` : html`<span></span>`}
  </div>`;
}

function removeTask(tpl, id) {
  const f = findTask(tpl, id);
  if (f) f.stage.tasks.splice(f.idx, 1);
  tpl.stages.forEach(s => s.tasks.forEach(t => {
    t.deps = (t.deps || []).filter(x => x !== id);
    if (t.anchor === id) t.anchor = 'T';
  }));
}

// ------------------------------------------------------------------ preview
function previewCard(tpl, id) {
  const T = sampleT[id];
  const tasks = allTasks(tpl);
  const pseudo = tasks.map(t => ({ id: t.id, anchor: t.anchor && t.anchor !== 'T' ? t.anchor : 'T', offset: Number(t.offset || 0), status: 'not_started', manualDue: false }));
  const cyc = findCycle(tasks);
  const dates = cyc ? {} : computeTaskDates(pseudo, { dueDate: T, eventDate: null }, makeCalendar(db.settings()));
  const rows = tasks.map(t => ({ t, date: dates[t.id] })).filter(r => r.date).sort((a, b) => a.date.localeCompare(b.date));
  const all = [T, ...rows.map(r => r.date)].sort();
  const min = all[0], max = all[all.length - 1];
  const span = Math.max(1, diffDays(max, min));
  const pos = dd => (diffDays(dd, min) / span) * 100;
  return html`<div class="card"><div class="card-head"><h3>${icon('calendar-dots')} Timeline preview</h3></div>
    <div class="card-body">
      <label class="fld mb16"><span>If T (statutory due / event date) is</span><input type="date" value="${T}" data-sample-t></label>
      ${cyc ? html`<div class="alert alert-err">${icon('warning')}<div>Circular dependency: ${cyc.join(' → ')}</div></div>` : ''}
      ${rows.length ? html`
        <div class="gantt mb16" style="padding-top:18px">
          ${rows.map(r => html`<div class="g-row" style="grid-template-columns:110px 1fr;min-height:24px">
            <div class="g-label small" title="${r.t.name}">${fmt(r.date)}</div>
            <div class="g-track" style="height:24px">
              <div class="g-line due" style="left:${pos(T)}%">${r === rows[0] ? html`<span style="color:var(--err)">T</span>` : ''}</div>
              <div class="g-bar ${r.date <= T ? '' : 'review'}" style="left:calc(${pos(r.date)}% - 4px);width:8px;top:5px;height:14px" title="${r.t.name}"></div>
            </div></div>`)}
        </div>
        <table class="table"><tbody>${rows.map(r => html`<tr>
          <td class="nowrap"><b>${fmt(r.date)}</b><span class="sub"><span class="offset">${offsetLabel(r.t, tpl)}</span></span></td>
          <td>${r.t.name}<span class="sub">${r.t.stageName}</span></td></tr>`)}</tbody></table>
        <p class="small muted mt16">Dates before T move earlier off weekends/holidays. Task-anchored dates use the planned date until the earlier task is actually completed.</p>`
      : html`<p class="small muted">Add tasks to see when each one falls.</p>`}
    </div></div>`;
}

// ------------------------------------------------------------------ task editor
function editTask(tpl, taskId, stageId, onDone) {
  const s = db.settings();
  const existing = taskId ? findTask(tpl, taskId).task : null;
  const t = existing ? clone(existing) : {
    id: db.newId('t'), name: '', description: '', owner: { type: 'obligationOwner' }, reviewer: { type: 'none' },
    anchor: 'T', offset: 0, deps: [], importance: '', checklist: [], requiredDocs: [], requiredFields: [], reminders: null, effort: null,
  };
  const others = allTasks(tpl).filter(x => x.id !== t.id);
  const off = Number(t.offset || 0);
  const ownerVal = t.owner?.type === 'user' ? t.owner.id : 'obligationOwner';
  const revVal = t.reviewer?.type === 'user' ? t.reviewer.id : (t.reviewer?.type || 'none');
  const users = db.all('users').filter(u => u.active !== false).sort((a, b) => a.name.localeCompare(b.name));

  const clRow = c => html`<div class="row cl-row"><input value="${c.text}" data-cl-text placeholder="Checklist item" style="flex:1;min-width:160px">
    <label class="check small"><input type="checkbox" data-cl-mand ${c.mandatory !== false ? raw('checked') : ''}> Mandatory</label>
    <button type="button" class="icon-btn sm" data-act="row-del" title="Remove">${icon('trash')}</button></div>`;
  const docRow = n => html`<div class="row doc-row-e"><input value="${n}" data-doc placeholder="e.g. Signed AOC-4 PDF" style="flex:1;min-width:160px">
    <button type="button" class="icon-btn sm" data-act="row-del" title="Remove">${icon('trash')}</button></div>`;

  const body = html`<form class="form" data-te>
    ${field({ name: 'name', label: 'Task name', value: t.name, required: true, placeholder: 'e.g. File AOC-4, capture SRN' })}
    ${field({ name: 'description', label: 'Instructions / SOP notes', type: 'textarea', rows: 4, value: t.description || '' })}
    <div class="fld-row">
      ${field({ name: 'owner', label: 'Owner (maker)', type: 'select', options: html`<option value="obligationOwner" ${ownerVal === 'obligationOwner' ? raw('selected') : ''}>Obligation's default owner</option>${users.map(u => html`<option value="${u.id}" ${ownerVal === u.id ? raw('selected') : ''}>${u.name}</option>`)}` })}
      ${field({ name: 'reviewer', label: 'Reviewer (checker)', type: 'select', help: 'When set, maker-checker applies: the task needs approval to close.', options: html`
        <option value="none" ${revVal === 'none' ? raw('selected') : ''}>No review</option>
        <option value="obligationReviewer" ${revVal === 'obligationReviewer' ? raw('selected') : ''}>Obligation's default reviewer</option>
        ${users.filter(u => (u.roles || []).some(r => ['reviewer', 'lead', 'admin'].includes(r))).map(u => html`<option value="${u.id}" ${revVal === u.id ? raw('selected') : ''}>${u.name}</option>`)}` })}
    </div>
    <fieldset><legend>Relative deadline</legend><div class="fld-row">
      ${field({ name: 'offsetAbs', label: 'Days', type: 'number', value: Math.abs(off), min: '0' })}
      ${field({ name: 'sign', label: 'Before / after', type: 'select', options: options([{ value: '-1', label: 'Before' }, { value: '1', label: 'After' }], off < 0 ? '-1' : '1') })}
      ${field({ name: 'anchor', label: 'Anchor', type: 'select', options: html`<option value="T" ${!t.anchor || t.anchor === 'T' ? raw('selected') : ''}>T – statutory due date / event date</option>${others.map(o => html`<option value="${o.id}" ${t.anchor === o.id ? raw('selected') : ''}>Completion of: ${o.name}</option>`)}` })}
    </div><p class="small muted" style="margin:8px 0 0">e.g. 30 days Before T → “T−30”. 15 days After completion of “Hold Board meeting” → due 15 days after it is actually done.</p></fieldset>
    <fieldset><legend>Depends on (finish-to-start)</legend>
      ${tpl.sequential ? html`<p class="small muted" style="margin:0">${icon('steps')} Step-by-step is on: this step waits for the step before it. Turn it off at the top of the builder to set dependencies by hand.</p>` : others.length ? html`<div class="stack" style="gap:6px;max-height:180px;overflow:auto">${others.map(o => html`<label class="check"><input type="checkbox" name="deps" value="${o.id}" ${t.deps?.includes(o.id) ? raw('checked') : ''}> ${o.name} <span class="small muted">· ${o.stageName}</span></label>`)}</div>`
        : html`<p class="small muted">No other tasks yet.</p>`}
      ${tpl.sequential ? '' : html`<p class="small muted" style="margin:6px 0 0">Unticked tasks can run in parallel.</p>`}
    </fieldset>
    <fieldset><legend>Checklist</legend><div class="stack" style="gap:8px" data-cl-list>${(t.checklist || []).map(clRow)}</div>
      <button type="button" class="link mt16" data-act="cl-add">${icon('plus')} Add item</button></fieldset>
    <fieldset><legend>Required documents (must be uploaded before closing)</legend><div class="stack" style="gap:8px" data-doc-list>${(t.requiredDocs || []).map(docRow)}</div>
      <button type="button" class="link mt16" data-act="doc-add">${icon('plus')} Add document</button></fieldset>
    <fieldset><legend>Required fields (captured on the task)</legend><div class="row" style="gap:16px">
      ${s.customFields.map(f => html`<label class="check"><input type="checkbox" name="requiredFields" value="${f.key}" ${t.requiredFields?.includes(f.key) ? raw('checked') : ''}> ${f.label}</label>`)}
    </div><p class="small muted" style="margin:6px 0 0">Add more fields in Admin → Custom fields.</p></fieldset>
    <div class="fld-row">
      ${field({ name: 'importance', label: 'Importance override', type: 'select', options: options(s.importance.map(i => ({ value: i.key, label: i.label })), t.importance || '', { blank: 'Inherit from obligation' }) })}
      ${field({ name: 'effort', label: 'Estimated effort (hours)', type: 'number', value: t.effort ?? '', min: '0' })}
    </div>
    <fieldset class="nf"><legend>${icon('bell-ringing')} Notifications for this step</legend>
      <p class="small muted" style="margin:0 0 8px">Who hears about what. The in-app bell always records it; email and push go out if ticked below.</p>
      <div class="table-wrap"><table class="table nf-grid"><thead><tr><th>When</th>${STEP_RECIPIENTS.map(r => html`<th>${r.label}</th>`)}</tr></thead>
        <tbody>${STEP_EVENTS.map(ev => html`<tr><td>${ev.label}</td>${STEP_RECIPIENTS.map(r => html`<td><input type="checkbox" data-nf="${ev.key}" value="${r.key}" aria-label="${ev.label}: ${r.label}" ${stepEventKinds(t, ev.key).includes(r.key) ? raw('checked') : ''}></td>`)}</tr>`)}</tbody></table></div>
      <div class="fld mt16"><span>Watchers</span>
        <div class="chips">${users.map(u => html`<label class="check"><input type="checkbox" name="nfWatchers" value="${u.id}" ${t.notify?.watchers?.includes(u.id) ? raw('checked') : ''}> ${u.name}</label>`)}</div>
        <small class="help">People outside the step (e.g. CFO, company secretary) who should be kept informed. Tick the “Watchers” column above for the events they get.</small></div>
      <div class="row mt16" style="gap:16px;align-items:center"><b class="small">Send by</b>
        <label class="check"><input type="checkbox" name="nfEmail" ${t.notify?.email !== false ? raw('checked') : ''}> Email</label>
        <label class="check"><input type="checkbox" name="nfPush" ${t.notify?.push !== false ? raw('checked') : ''}> Push</label>
        <span class="small muted">In-app bell: always</span></div>
      <div class="fld-row mt16">
        ${field({ name: 'reminders', label: 'Reminder days override', value: (t.reminders || []).join(', '), placeholder: 'Blank = default', help: 'Days before the step’s deadline, e.g. 7, 3, 1, 0' })}
        <p class="small muted" style="align-self:center;margin:0">Overdue steps also follow the escalation ladder for their importance (Admin → Reminders). Anyone ticked under “Overdue” is added to every escalation.</p>
      </div>
      <button type="button" class="link mt16" data-act="nf-reset">${icon('arrow-counter-clockwise')} Reset notifications to defaults</button>
    </fieldset>
  </form>`;

  openModal({
    title: existing ? `Edit task – ${existing.name}` : 'New task', wide: true, body,
    actions: [{ label: 'Cancel', kind: 'ghost' }, {
      label: existing ? 'Apply' : 'Add task', kind: 'primary', onClick: (close, root) => {
        const form = root.querySelector('form');
        if (!form.reportValidity()) return false;
        const v = readForm(form);
        const arr = x => (x === undefined ? [] : [].concat(x));
        const abs = Math.abs(Number(v.offsetAbs || 0));
        const next = {
          ...t,
          name: v.name, description: v.description || '',
          owner: v.owner === 'obligationOwner' ? { type: 'obligationOwner' } : { type: 'user', id: v.owner },
          reviewer: v.reviewer === 'none' ? { type: 'none' } : v.reviewer === 'obligationReviewer' ? { type: 'obligationReviewer' } : { type: 'user', id: v.reviewer },
          anchor: v.anchor || 'T', offset: abs === 0 ? 0 : abs * Number(v.sign || 1),
          deps: arr(v.deps),
          importance: v.importance || null,
          checklist: [...root.querySelectorAll('.cl-row')].map(r => ({ text: r.querySelector('[data-cl-text]').value.trim(), mandatory: r.querySelector('[data-cl-mand]').checked })).filter(c => c.text),
          requiredDocs: [...root.querySelectorAll('[data-doc]')].map(i => i.value.trim()).filter(Boolean),
          requiredFields: arr(v.requiredFields),
          reminders: (() => { const a = String(v.reminders || '').split(/[,\s;]+/).filter(Boolean).map(Number).filter(n => Number.isFinite(n) && n >= 0); return a.length ? [...new Set(a)].sort((x, y) => y - x) : null; })(),
          effort: v.effort ? Number(v.effort) : null,
          notify: (() => {
            const events = Object.fromEntries(STEP_EVENTS.map(ev => [ev.key, [...root.querySelectorAll(`[data-nf="${ev.key}"]:checked`)].map(i => i.value)]));
            const watchers = arr(v.nfWatchers);
            const same = (a, b) => a.length === b.length && a.every(x => b.includes(x));
            const isDefault = STEP_EVENTS.every(ev => same(events[ev.key], ev.def)) && !watchers.length && !!v.nfEmail && !!v.nfPush;
            return isDefault ? null : { events, watchers, email: !!v.nfEmail, push: !!v.nfPush };
          })(),
        };
        if (next.notify && !next.notify.watchers.length && Object.values(next.notify.events).some(k => k.includes('watchers'))) { toast('Pick at least one watcher, or untick the Watchers column', 'err'); return false; }
        if (next.notify && !Object.values(next.notify.events).some(k => k.length)) { toast('Nobody would be notified about this step – tick at least one box', 'err'); return false; }
        if (!next.importance) delete next.importance;
        const trial = allTasks(tpl).filter(x => x.id !== next.id).concat([next]);
        const cyc = findCycle(trial);
        if (cyc) { toast(`Circular dependency: ${cyc.join(' → ')}`, 'err'); return false; }
        if (existing) { const f = findTask(tpl, existing.id); f.stage.tasks[f.idx] = next; }
        else tpl.stages.find(x => x.id === stageId).tasks.push(next);
        onDone();
      },
    }],
    onMount(root) {
      on(root, 'click', '[data-act=cl-add]', () => root.querySelector('[data-cl-list]').insertAdjacentHTML('beforeend', String(clRow({ text: '', mandatory: true }))));
      on(root, 'click', '[data-act=doc-add]', () => root.querySelector('[data-doc-list]').insertAdjacentHTML('beforeend', String(docRow(''))));
      on(root, 'click', '[data-act=row-del]', (e, b) => b.closest('.cl-row, .doc-row-e').remove());
      on(root, 'click', '[data-act=nf-reset]', () => {
        root.querySelectorAll('[data-nf]').forEach(i => { i.checked = STEP_EVENTS.find(ev => ev.key === i.dataset.nf).def.includes(i.value); });
        root.querySelectorAll('[name=nfWatchers]').forEach(i => { i.checked = false; });
        root.querySelector('[name=nfEmail]').checked = true; root.querySelector('[name=nfPush]').checked = true;
      });
      root.querySelector('form').addEventListener('submit', e => e.preventDefault());
    },
  });
}

// ------------------------------------------------------------------ save
async function save(id, d) {
  const tpl = d.tpl;
  if (!tpl.name?.trim()) throw new Error('Template name is required');
  chain(tpl);
  const tasks = allTasks(tpl);
  const bad = tasks.find(t => !t.name?.trim());
  if (bad) throw new Error('Every task needs a name');
  const cyc = findCycle(tasks);
  if (cyc) throw new Error(`Circular dependency: ${cyc.join(' → ')}`);
  const ids = new Set(tasks.map(t => t.id));
  tpl.stages.forEach(s => s.tasks.forEach(t => { t.deps = (t.deps || []).filter(x => ids.has(x)); if (t.anchor !== 'T' && !ids.has(t.anchor)) t.anchor = 'T'; }));
  const old = db.get('templates', id);
  const version = (old?.version || 0) + 1;
  const doc = { ...clone(tpl), name: tpl.name.trim(), version, updatedAt: new Date().toISOString() };
  d.dirty = false;
  try { await db.put('templates', doc); } catch (e) { d.dirty = true; throw e; }
  await audit('edited', 'template', id, `Saved template "${doc.name}" as v${version} – ${doc.stages.length} stage(s), ${tasks.length} task(s)`, { before: { version: old?.version, tasks: old ? allTasks(old).length : 0 }, after: { version, tasks: tasks.length } });
  toast(`Saved as v${version}. Applies to future cycles.`);
}
