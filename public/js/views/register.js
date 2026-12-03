// Compliance Register: archive of every completed filing/cycle with acknowledgements and proof.
import { db } from '../data.js';
import { html, mount, on, icon, options, empty, errorToast } from '../ui.js';
import { fmt, fyStartYear, fyLabel } from '../shared/dates.js';
import { openFile, fileHref } from '../files.js';
import { exportExcel } from '../excel.js';

const state = { fy: '', regulator: '', q: '' };
const ACK_KEYS = ['srn', 'arn', 'ackNo', 'challanNo', 'filingDate', 'amountPaid'];

export function registerRows() {
  const s = db.settings();
  const fyM = s.fyStartMonth || 4;
  const labels = Object.fromEntries(s.customFields.map(f => [f.key, f.label]));
  return db.all('instances').filter(i => i.status === 'completed').map(i => {
    const tasks = db.where('tasks', t => t.instanceId === i.id);
    const acks = [];
    tasks.forEach(t => ACK_KEYS.forEach(k => {
      const v = t.fields?.[k];
      if (String(v ?? '').trim()) acks.push({ key: k, label: labels[k] || k, value: k === 'filingDate' ? fmt(v) : k === 'amountPaid' ? `₹${v}` : v });
    }));
    const files = db.where('files', f => f.instanceId === i.id && !f.deleted);
    return { inst: i, fy: fyStartYear(i.dueDate, fyM), acks, files };
  }).sort((a, b) => (b.inst.completedAt || '').localeCompare(a.inst.completedAt || ''));
}

export async function render(el) {
  const s = db.settings();
  const fyM = s.fyStartMonth || 4;
  const all = registerRows();
  const fys = [...new Set(all.map(r => r.fy))].sort((a, b) => b - a);
  const q = state.q.toLowerCase();
  const rows = all.filter(r => (!state.fy || String(r.fy) === state.fy) && (!state.regulator || r.inst.regulator === state.regulator) &&
    (!q || [r.inst.obligationName, r.inst.periodLabel, r.inst.regulator, ...r.acks.map(a => a.value), ...r.files.map(f => f.name)].join(' ').toLowerCase().includes(q)));

  mount(el, html`<div class="page">
    <div class="page-head">
      <div><div class="eyebrow">Records</div><h1>Compliance Register</h1><div class="sub">Every completed filing with its acknowledgement and proof — for auditors and IRDAI inspections</div></div>
      <div class="actions"><button class="btn ghost" data-act="export">${icon('file-xls')} Export to Excel</button></div>
    </div>
    <div class="filters">
      <input type="search" data-f="q" placeholder="Search obligation, SRN, ARN, file…" value="${state.q}">
      <select data-f="fy" aria-label="Financial year">${options(fys.map(y => ({ value: String(y), label: fyLabel(y, fyM) })), state.fy, { blank: 'All years' })}</select>
      <select data-f="regulator" aria-label="Regulator">${options(s.regulators, state.regulator, { blank: 'All regulators' })}</select>
      <span class="small muted">${rows.length} record(s)</span>
    </div>
    <div class="card"><div class="card-body flush">${rows.length ? html`<div class="table-wrap"><table class="table responsive">
      <thead><tr><th>Obligation</th><th>Regulator</th><th>Statutory due</th><th>Completed</th><th>Acknowledgements</th><th>Proof documents</th></tr></thead>
      <tbody>${rows.map(r => html`<tr class="click" data-href="#/instance/${encodeURIComponent(r.inst.id)}">
        <td class="title"><b>${r.inst.obligationName}</b><span class="sub">${r.inst.periodLabel} · ${fyLabel(r.fy, fyM)}</span></td>
        <td><span class="tag">${r.inst.regulator}</span></td>
        <td class="nowrap">${fmt(r.inst.dueDate)}</td>
        <td class="nowrap">${fmt(r.inst.completedAt)} ${r.inst.onTime ? html`<span class="badge tone-green">On time</span>` : html`<span class="badge tone-red">Late</span>`}</td>
        <td class="small">${r.acks.length ? r.acks.map(a => html`<div><b>${a.label}:</b> ${a.value}</div>`) : html`<span class="muted">—</span>`}</td>
        <td class="small">${r.files.length ? r.files.map(f => html`<div><button class="link" data-file="${f.id}">${icon(f.storage === 'link' ? 'link' : 'file')} ${f.docName || f.name}</button></div>`) : html`<span class="muted">—</span>`}</td>
      </tr>`)}</tbody></table></div>` : empty('No completed filings match these filters.', 'archive')}</div></div>
  </div>`);

  const page = el.firstElementChild;
  on(page, 'change', 'select[data-f]', (e, t) => { state[t.dataset.f] = t.value; render(el); });
  on(page, 'input', 'input[data-f=q]', (e, t) => {
    state.q = t.value; clearTimeout(render._t);
    render._t = setTimeout(async () => { await render(el); const i = el.querySelector('input[data-f=q]'); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }, 250);
  });
  on(page, 'click', '[data-file]', (e, b) => { e.stopPropagation(); const f = db.get('files', b.dataset.file); if (f) openFile(f).catch(errorToast); });
  on(page, 'click', 'tr[data-href]', (e, tr) => { if (!e.target.closest('button,a')) location.hash = tr.dataset.href; });
  on(page, 'click', '[data-act=export]', () => {
    try {
      exportExcel(`Compliance_Register_${new Date().toISOString().slice(0, 10)}`, rows.map(r => ({
        Obligation: r.inst.obligationName, Period: r.inst.periodLabel, FY: fyLabel(r.fy, fyM), Regulator: r.inst.regulator,
        'Statutory due': fmt(r.inst.dueDate), Completed: fmt(r.inst.completedAt), 'On time': r.inst.onTime ? 'Yes' : 'No',
        Acknowledgements: r.acks.map(a => `${a.label}: ${a.value}`).join('; '),
        'Proof documents': r.files.map(f => `${f.docName || f.name}${fileHref(f) ? ` (${fileHref(f)})` : ''}`).join('; '),
        Extensions: (r.inst.extensions || []).map(x => `${fmt(x.from)} → ${fmt(x.to)} (${x.ref || x.reason || ''})`).join('; '),
      })));
    } catch (err) { errorToast(err); }
  });
}
