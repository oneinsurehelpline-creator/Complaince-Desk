// Process Templates list (#/templates)
import { db } from '../data.js';
import { html, mount, on, icon, can, toast, errorToast, formDialog, confirmDialog, empty, fmt } from '../ui.js';
import { audit } from '../services.js';

export async function render(el) {
  const manage = can.manage();
  const obs = db.all('obligations');
  const tpls = db.all('templates').sort((a, b) => a.name.localeCompare(b.name));
  const usedBy = id => obs.filter(o => o.templateId === id);

  mount(el, html`<div class="page">
    <div class="page-head">
      <div><div class="eyebrow">Process Flow Builder</div><h1>Process Templates</h1>
        <div class="sub">Reusable flows: stages, tasks, relative deadlines, dependencies, checklists and required proof.</div></div>
      <div class="actions">${manage ? html`<button class="btn primary" data-act="new">${icon('plus')} New template</button>` : ''}</div>
    </div>
    <div class="card"><div class="table-wrap">
      ${tpls.length ? html`<table class="table responsive">
        <thead><tr><th>Template</th><th>Stages</th><th>Tasks</th><th>Version</th><th>Used by</th><th></th></tr></thead>
        <tbody>${tpls.map(t => {
          const used = usedBy(t.id);
          const nTasks = (t.stages || []).reduce((n, s) => n + (s.tasks || []).length, 0);
          return html`<tr class="click" data-id="${t.id}">
            <td class="title"><b>${t.name}</b>${t.description ? html`<span class="sub">${t.description}</span>` : ''}</td>
            <td>${(t.stages || []).length}</td><td>${nTasks}</td>
            <td><span class="tag">v${t.version || 1}</span>${t.updatedAt ? html`<span class="sub">${fmt(t.updatedAt.slice(0, 10))}</span>` : ''}</td>
            <td>${used.length ? html`${used.length} obligation${used.length > 1 ? 's' : ''}<span class="sub">${used.slice(0, 2).map(o => o.name).join(', ')}${used.length > 2 ? '…' : ''}</span>` : html`<span class="muted">Not used</span>`}</td>
            <td class="nowrap right">${manage ? html`
              <button class="icon-btn sm" data-act="dup" title="Duplicate">${icon('copy')}</button>
              <button class="icon-btn sm" data-act="del" ${used.length ? html`disabled title="In use by ${used.length} obligation(s) – unlink them first"` : html`title="Delete"`}>${icon('trash')}</button>` : ''}
              <a class="btn sm ghost" href="#/template/${encodeURIComponent(t.id)}">${manage ? 'Edit' : 'View'}</a></td>
          </tr>`;
        })}</tbody></table>` : empty('No templates yet. Create one to define how an obligation is worked.', 'flow-arrow')}
    </div></div>
  </div>`);

  const page = el.firstElementChild;
  on(page, 'click', 'tr[data-id]', (e, tr) => {
    if (e.target.closest('button, a')) return;
    location.hash = `#/template/${encodeURIComponent(tr.dataset.id)}`;
  });
  on(page, 'click', '[data-act=new]', async () => {
    const v = await formDialog('New process template', [
      { name: 'name', label: 'Name', required: true, placeholder: 'e.g. GST quarterly return' },
      { name: 'description', label: 'Description', type: 'textarea', rows: 2, placeholder: 'What T means for this flow, notes…' },
    ], { okLabel: 'Create & open builder' });
    if (!v) return;
    try {
      const t = await db.put('templates', { id: db.newId('tpl_'), name: v.name, description: v.description || '', version: 1, stages: [{ id: db.newId('s'), name: 'Stage 1', tasks: [] }], createdAt: new Date().toISOString() });
      await audit('created', 'template', t.id, `Created template "${t.name}"`);
      location.hash = `#/template/${encodeURIComponent(t.id)}`;
    } catch (err) { errorToast(err); }
  });
  on(page, 'click', '[data-act=dup]', async (e, b) => {
    const src = db.get('templates', b.closest('tr').dataset.id);
    try {
      const copy = JSON.parse(JSON.stringify(src));
      copy.id = db.newId('tpl_'); copy.name = `Copy of ${src.name}`; copy.version = 1; copy.createdAt = new Date().toISOString(); delete copy.updatedAt;
      await db.put('templates', copy);
      await audit('created', 'template', copy.id, `Duplicated template "${src.name}" as "${copy.name}"`);
      toast('Template duplicated');
      location.hash = `#/template/${encodeURIComponent(copy.id)}`;
    } catch (err) { errorToast(err); }
  });
  on(page, 'click', '[data-act=del]', async (e, b) => {
    const t = db.get('templates', b.closest('tr').dataset.id);
    if (usedBy(t.id).length) return;
    if (!(await confirmDialog('Delete template', `Delete "${t.name}"? Running cycles keep their tasks.`, { okLabel: 'Delete', danger: true }))) return;
    try {
      await db.del('templates', t.id);
      await audit('deleted', 'template', t.id, `Deleted template "${t.name}"`, { before: t });
      toast('Template deleted');
    } catch (err) { errorToast(err); }
  });
}
