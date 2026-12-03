// UI helpers: safe HTML templating, icons, badges, modals, toasts, dialogs, permissions.
import { db } from './data.js';
import { TASK_STATUS, ROLES, isExternalUser, accessExpired } from './shared/defaults.js';
import { fmt, relDays, diffDays, todayIST } from './shared/dates.js';
import { session } from './auth.js';

// ------------------------------------------------------------------ templating
export class Raw { constructor(s) { this.s = s; } toString() { return this.s; } }
export const raw = s => new Raw(String(s ?? ''));
export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function renderVal(v) {
  if (v == null || v === false || v === true) return '';
  if (v instanceof Raw) return v.s;
  if (Array.isArray(v)) return v.map(renderVal).join('');
  return esc(v);
}
/** Tagged template: interpolations are escaped unless wrapped in raw() / html``. */
export function html(strings, ...vals) {
  let out = strings[0];
  vals.forEach((v, i) => { out += renderVal(v) + strings[i + 1]; });
  return new Raw(out);
}
export function mount(el, content) { el.innerHTML = renderVal(content); }
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
/** Delegate events: on(root, 'click', '[data-act=x]', handler) */
export function on(root, type, sel, fn) {
  root.addEventListener(type, e => { const t = e.target.closest(sel); if (t && root.contains(t)) fn(e, t); });
}

// ------------------------------------------------------------------ small components
export const icon = (name, cls = '') => raw(`<i class="ph ph-${esc(name)} ${esc(cls)}" aria-hidden="true"></i>`);
export const today = () => todayIST();
export { fmt, relDays };

export function user(id) { return db.get('users', id); }
export function userName(id) { if (!id) return '—'; if (id === 'system') return 'System'; return db.get('users', id)?.name || 'Unknown user'; }
export function initials(name) { return String(name || '?').split(/\s+/).map(p => p[0]).slice(0, 2).join('').toUpperCase(); }
export function avatar(id, size = '') {
  const n = userName(id);
  return html`<span class="avatar ${size}" title="${n}">${initials(n)}</span>`;
}
export function personChip(id) {
  if (!id) return html`<span class="muted">—</span>`;
  return html`<span class="person">${avatar(id, 'sm')}<span>${userName(id)}</span></span>`;
}
export function statusBadge(status) {
  const s = TASK_STATUS[status] || { label: status, tone: 'grey' };
  return html`<span class="badge tone-${s.tone}">${s.label}</span>`;
}
export function importanceInfo(key) {
  return db.settings().importance.find(i => i.key === key) || { key, label: key || '—', color: '#9AA3AF' };
}
export function importancePill(key) {
  const i = importanceInfo(key);
  return html`<span class="imp" style="--c:${i.color}"><span class="dot"></span>${i.label}</span>`;
}
export function dueLabel(due, status) {
  if (!due) return html`<span class="muted">—</span>`;
  if (status === 'done' || status === 'na') return html`<span class="muted">${fmt(due)}</span>`;
  const n = diffDays(due, todayIST());
  const cls = n < 0 ? 'due-over' : n === 0 ? 'due-today' : n <= 7 ? 'due-soon' : '';
  return html`<span class="due ${cls}" title="${relDays(due, todayIST())}">${fmt(due)}<small>${relDays(due, todayIST())}</small></span>`;
}
export function roleLabels(roles = []) { return roles.map(r => ROLES.find(x => x.key === r)?.label || r).join(', '); }
export function empty(text, ico = 'check-circle') {
  return html`<div class="empty">${icon(ico)}<p>${text}</p></div>`;
}
export function options(list, selected, { blank } = {}) {
  const items = list.map(o => (typeof o === 'string' ? { value: o, label: o } : o));
  return html`${blank !== undefined ? html`<option value="">${blank}</option>` : ''}${items.map(o => html`<option value="${o.value}" ${String(o.value) === String(selected ?? '') ? raw('selected') : ''}>${o.label}</option>`)}`;
}
export function userOptions(selected, { blank = 'Select person', filter } = {}) {
  const us = db.all('users').filter(u => u.active !== false && (!filter || filter(u))).sort((a, b) => a.name.localeCompare(b.name));
  return options(us.map(u => ({ value: u.id, label: personLabel(u) })), selected, { blank });
}
export function progressBar(done, total) {
  const pct = total ? Math.round((done / total) * 100) : 0;
  return html`<span class="progress" title="${done} of ${total} done"><span style="width:${pct}%"></span></span>`;
}

// ------------------------------------------------------------------ permissions
export const me = () => session.user;
export const has = (...roles) => !!me()?.roles?.some(r => roles.includes(r));
export const isExternal = (u = me()) => isExternalUser(u);
export const isExpired = u => accessExpired(u, todayIST());
/** "Name (Org)" for external users, plain name for staff. */
export const personLabel = u => (u ? (u.external ? `${u.name} (${u.organisation || 'External'})` : u.name) : '—');
export const can = {
  admin: () => has('admin'),
  manage: () => has('admin', 'lead'),                    // templates, obligations, deadlines, reassign
  work: t => !!t && (t.ownerId === me()?.id || has('admin', 'lead')),
  review: t => !!t && ((t.reviewerId === me()?.id && has('reviewer', 'lead', 'admin')) || has('lead', 'admin')),
  comment: () => !has('viewer') || has('admin', 'lead', 'member', 'reviewer'),
  readOnly: () => has('viewer') && !has('admin', 'lead', 'member', 'reviewer'),
};

// ------------------------------------------------------------------ toasts
export function toast(msg, tone = 'ok') {
  let wrap = $('#toasts');
  if (!wrap) { wrap = document.createElement('div'); wrap.id = 'toasts'; document.body.appendChild(wrap); }
  const el = document.createElement('div');
  el.className = `toast toast-${tone}`; el.setAttribute('role', 'status');
  el.textContent = msg;
  wrap.appendChild(el);
  setTimeout(() => el.classList.add('out'), 3200);
  setTimeout(() => el.remove(), 3700);
}
export function errorToast(e) { console.error(e); toast(e?.message || String(e), 'err'); }

// ------------------------------------------------------------------ modals
let modalDepth = 0;
export const modalOpen = () => modalDepth > 0;
/**
 * openModal({ title, body, wide, actions:[{label, kind:'primary'|'ghost'|'danger', onClick(close, root) -> false to keep open}], onMount(root, close) })
 */
export function openModal({ title, body, wide = false, actions = [{ label: 'Close', kind: 'ghost' }], onMount, onClose }) {
  const back = document.createElement('div');
  back.className = 'modal-back';
  back.innerHTML = renderVal(html`
    <div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true" aria-label="${title}">
      <header class="modal-head"><h3>${title}</h3><button class="icon-btn" data-x aria-label="Close">${icon('x')}</button></header>
      <div class="modal-body">${body}</div>
      ${actions.length ? html`<footer class="modal-foot">${actions.map((a, i) => html`<button class="btn ${a.kind || 'ghost'}" data-i="${i}">${a.label}</button>`)}</footer>` : ''}
    </div>`);
  document.body.appendChild(back);
  modalDepth++;
  const root = back.querySelector('.modal');
  let closed = false;
  const close = () => {
    if (closed) return; closed = true; modalDepth--; back.remove(); document.removeEventListener('keydown', onKey); onClose?.();
  };
  const onKey = e => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  back.addEventListener('mousedown', e => { if (e.target === back) close(); });
  back.querySelector('[data-x]').onclick = close;
  back.querySelectorAll('.modal-foot [data-i]').forEach(b => {
    b.onclick = async () => {
      const a = actions[Number(b.dataset.i)];
      if (!a.onClick) return close();
      b.disabled = true;
      try { const r = await a.onClick(close, root); if (r !== false) close(); }
      catch (e) { errorToast(e); }
      finally { b.disabled = false; }
    };
  });
  onMount?.(root, close);
  setTimeout(() => root.querySelector('input:not([type=hidden]),select,textarea')?.focus(), 30);
  return { close, root };
}

export function confirmDialog(title, message, { okLabel = 'Confirm', danger = false } = {}) {
  return new Promise(res => {
    let result = false;
    openModal({
      title, body: html`<p>${message}</p>`,
      actions: [{ label: 'Cancel', kind: 'ghost' }, { label: okLabel, kind: danger ? 'danger' : 'primary', onClick: () => { result = true; } }],
      onClose: () => res(result),
    });
  });
}

/**
 * formDialog(title, fields:[{name,label,type:'text'|'textarea'|'date'|'select'|'number', required, value, options(raw html), help}])
 * resolves to an object of values, or null if cancelled.
 */
export function formDialog(title, fields, { okLabel = 'Save', intro } = {}) {
  return new Promise(res => {
    let result = null;
    openModal({
      title,
      body: html`${intro ? html`<p class="muted">${intro}</p>` : ''}<form class="form" data-fd>${fields.map(f => field(f))}</form>`,
      actions: [{ label: 'Cancel', kind: 'ghost' }, {
        label: okLabel, kind: 'primary', onClick: (close, root) => {
          const form = root.querySelector('form');
          if (!form.reportValidity()) return false;
          result = readForm(form);
        },
      }],
      onMount: root => root.querySelector('form').addEventListener('submit', e => { e.preventDefault(); root.querySelector('.modal-foot .primary')?.click(); }),
      onClose: () => res(result),
    });
  });
}
export function field(f) {
  const req = f.required ? raw('required') : '';
  let input;
  if (f.type === 'textarea') input = html`<textarea name="${f.name}" rows="${f.rows || 3}" ${req} placeholder="${f.placeholder || ''}">${f.value ?? ''}</textarea>`;
  else if (f.type === 'select') input = html`<select name="${f.name}" ${req}>${f.options}</select>`;
  else input = html`<input name="${f.name}" type="${f.type || 'text'}" value="${f.value ?? ''}" ${req} placeholder="${f.placeholder || ''}" ${f.min ? raw(`min="${esc(f.min)}"`) : ''}>`;
  return html`<label class="fld"><span>${f.label}${f.required ? html`<em>*</em>` : ''}</span>${input}${f.help ? html`<small class="help">${f.help}</small>` : ''}</label>`;
}
export function readForm(form) {
  const out = {};
  new FormData(form).forEach((v, k) => {
    if (k in out) out[k] = [].concat(out[k], v); else out[k] = typeof v === 'string' ? v.trim() : v;
  });
  return out;
}
