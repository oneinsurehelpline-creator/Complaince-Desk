// App shell: layout, navigation, router, notification bell.
import { CONFIG } from './config.js';
import { db } from './data.js';
import { startAuth, session, signOutUser } from './auth.js';
import { html, raw, mount, icon, avatar, roleLabels, has, modalOpen, $, on, esc, errorToast, toast, openModal, isExternal, empty } from './ui.js';
import { registerSW, watchNotifications, pushPermission, deviceEnabledFor, enablePush, disablePush, testPush } from './push.js';
import { fmtDateTime, fmt as fmtDate } from './shared/dates.js';

const NAV = [
  { group: 'Work', path: 'dashboard', label: 'Dashboard', icon: 'squares-four', show: () => true },
  { group: 'Work', path: 'my', label: 'My Tasks', icon: 'check-square', show: () => has('admin', 'lead', 'member', 'reviewer'), badge: () => myOpenCount() },
  { group: 'Work', path: 'cycles', label: 'Compliance Tracker', icon: 'list-checks', show: () => true },
  { group: 'Work', path: 'calendar', label: 'Calendar', icon: 'calendar-blank', show: () => true },
  { group: 'Library', path: 'obligations', label: 'Obligations', icon: 'scales', show: () => true },
  { group: 'Library', path: 'templates', label: 'Process Templates', icon: 'flow-arrow', show: () => has('admin', 'lead') },
  { group: 'Library', path: 'register', label: 'Compliance Register', icon: 'archive', show: () => true },
  { group: 'Insights', path: 'reports', label: 'Reports', icon: 'chart-bar', show: () => true },
  { group: 'Insights', path: 'audit', label: 'Audit Trail', icon: 'clock-counter-clockwise', show: () => has('admin', 'lead', 'viewer') },
  { group: 'Settings', path: 'admin', label: 'Admin', icon: 'gear-six', show: () => has('admin') },
];

// ------------------------------------------------------------------ theme (light / dark / system)
const THEME_KEY = 'cdesk:theme';
function currentTheme() {
  const set = document.documentElement.getAttribute('data-theme');
  if (set) return set;
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}
function setTheme(t) {
  document.documentElement.setAttribute('data-theme', t);
  try { localStorage.setItem(THEME_KEY, t); } catch { /* ignore */ }
  const meta = document.querySelector('meta[name=theme-color]');
  if (meta) meta.content = t === 'dark' ? '#08121C' : '#00243E';
  renderTopTools();
}
const todayLabel = () => new Intl.DateTimeFormat('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' }).format(new Date());

const ROUTES = {
  dashboard: () => import('./views/dashboard.js'),
  my: () => import('./views/mytasks.js'),
  task: () => import('./views/task.js'),
  cycles: () => import('./views/cycles.js'),
  instance: () => import('./views/instance.js'),
  calendar: () => import('./views/calendar.js'),
  obligations: () => import('./views/obligations.js'),
  templates: () => import('./views/templates.js'),
  template: () => import('./views/builder.js'),
  register: () => import('./views/register.js'),
  reports: () => import('./views/reports.js'),
  audit: () => import('./views/audit.js'),
  admin: () => import('./views/admin.js'),
};

function myOpenCount() {
  const id = session.user?.id; const t = new Date().toISOString().slice(0, 10);
  return db.where('tasks', x => ((x.ownerId === id && !['done', 'na', 'submitted', 'na_pending'].includes(x.status)) || (x.reviewerId === id && x.status === 'submitted')) && x.dueDate && x.dueDate <= t).length || '';
}

function defaultRoute() { return isExternal() ? 'my' : has('admin', 'lead', 'viewer') && !has('member') ? 'dashboard' : 'my'; }

// External users (auditors, consultants…) only get My Tasks and the tasks shared with them.
const EXTERNAL_ROUTES = ['my', 'task'];
function externalBlocked(path, params) {
  if (!isExternal()) return false;
  if (!EXTERNAL_ROUTES.includes(path)) return true;
  if (path === 'task') {
    const t = db.get('tasks', params[0]);
    return !!t && t.ownerId !== session.user.id && t.reviewerId !== session.user.id;
  }
  return false;
}

function parseHash() {
  const h = location.hash.replace(/^#\/?/, '');
  const [path, ...rest] = h.split('/');
  return { path: path || defaultRoute(), params: rest.map(decodeURIComponent) };
}

let current = { path: null, params: [] };
let pending = false;

async function route() {
  const { path, params } = parseHash();
  const loader = ROUTES[path];
  const main = $('#main');
  if (!loader) { location.hash = `#/${defaultRoute()}`; return; }
  if (externalBlocked(path, params)) {
    if (path === 'task') { current = { path, params }; renderNav(); mount($('#main'), html`<div class="page">${empty('This task has not been shared with you.', 'lock')}<p class="center"><a href="#/my">Back to My Tasks</a></p></div>`); return; }
    location.hash = '#/my'; return;
  }
  current = { path, params };
  renderNav();
  try {
    const mod = await loader();
    if (current.path !== path) return;
    main.scrollTop = 0; window.scrollTo(0, 0);
    await mod.render(main, params);
    document.title = `${$('#main h1')?.textContent || 'ComplianceDesk'} · ComplianceDesk`;
  } catch (e) {
    errorToast(e);
    mount(main, html`<div class="page"><h1>Something went wrong</h1><pre class="err">${e.stack || e.message}</pre></div>`);
  }
  document.body.classList.remove('nav-open');
}

async function rerender() {
  pending = false;
  const loader = ROUTES[current.path]; if (!loader) return;
  const main = $('#main');
  const y = window.scrollY;
  const mod = await loader();
  await mod.render(main, current.params, { refresh: true });
  window.scrollTo(0, y);
}

function busy() {
  const a = document.activeElement;
  return modalOpen() || (a && $('#main')?.contains(a) && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && a.type !== 'checkbox' && a.type !== 'file');
}

function renderNav() {
  const u = session.user;
  let lastGroup = null;
  mount($('#nav'), html`
    <a class="brand" href="#/${defaultRoute()}" aria-label="ComplianceDesk home">
      <img class="mark" src="assets/mark.svg" alt="" width="36" height="36">
      <span class="wm"><b>ComplianceDesk</b><img src="assets/logo-wordmark.png" alt="OneInsure" width="94" height="16" style="height:16px"></span></a>
    <nav aria-label="Main">${NAV.filter(n => n.show() && (!isExternal() || EXTERNAL_ROUTES.includes(n.path))).map(n => {
      const b = n.badge?.();
      const active = current.path === n.path || (n.path === 'cycles' && current.path === 'instance') || (n.path === 'templates' && current.path === 'template') || (n.path === 'my' && current.path === 'task');
      const head = n.group !== lastGroup ? html`<div class="nav-group">${n.group}</div>` : '';
      lastGroup = n.group;
      return html`${head}<a href="#/${n.path}" class="${active ? 'active' : ''}" ${active ? raw('aria-current="page"') : ''}>${icon(n.icon)}<span>${n.label}</span>${b ? html`<em class="count" aria-label="${b} due">${b}</em>` : ''}</a>`;
    })}</nav>
    <div class="nav-foot">
      ${CONFIG.mode === 'demo' ? html`<div class="mode-tag">${icon('flask')} Demo mode</div>` : ''}
      ${isExternal() ? html`<div class="ext-tag"><span>${icon('globe-hemisphere-east')} External access · ${u.organisation || ''}</span>${u.accessUntil ? html`<small>until ${fmtDate(u.accessUntil)}</small>` : ''}</div>` : ''}
      <div class="me">${avatar(u.id)}<div><b>${u.name}</b><small>${roleLabels(u.roles)}</small></div></div>
      <button class="btn ghost sm block" data-act="my-notif">${icon('bell-ringing')} My notifications</button>
      <button class="btn ghost sm block" data-act="signout">${icon('sign-out')} ${CONFIG.mode === 'demo' ? 'Switch user' : 'Sign out'}</button>
    </div>`);
  renderBell();
  renderTopTools();
}

function renderTopTools() {
  const el = $('#theme-tgl');
  if (!el) return;
  const dark = currentTheme() === 'dark';
  mount(el, html`<button class="icon-btn" data-act="theme" aria-label="${dark ? 'Switch to light theme' : 'Switch to dark theme'}" title="${dark ? 'Light theme' : 'Dark theme'}">${icon(dark ? 'sun' : 'moon')}</button>`);
}

function renderBell() {
  const mine = db.where('notifications', n => n.userId === session.user.id && !n.hidden).sort((a, b) => (b.at || '').localeCompare(a.at || ''));
  const unread = mine.filter(n => !n.read).length;
  mount($('#bell'), html`
    <button class="icon-btn bell" data-act="bell" aria-label="Notifications">${icon('bell')}${unread ? html`<em>${unread > 99 ? '99+' : unread}</em>` : ''}</button>
    <div class="bell-pop" hidden>
      <header><b>Notifications</b>${unread ? html`<button class="link" data-act="readall">Mark all read</button>` : ''}</header>
      <div class="bell-list">${mine.length ? mine.slice(0, 40).map(n => html`
        <a class="notif ${n.read ? '' : 'unread'}" href="${n.link || '#'}" data-nid="${n.id}">
          <b>${n.title}</b>${n.body ? html`<span>${n.body}</span>` : ''}<small>${fmtDateTime(n.at)}</small></a>`) : html`<p class="muted pad">Nothing yet.</p>`}
      </div>
    </div>`);
}

/** Each user's own notification preferences + push on this device. */
function myNotifications() {
  const u = () => db.get('users', session.user.id) || session.user;
  const s = db.settings();
  const status = () => {
    const p = pushPermission();
    if (p === 'unsupported') return { tone: 'muted', text: 'Not supported in this browser (needs HTTPS or localhost; on iPhone, add ComplianceDesk to the Home Screen first).' };
    if (p === 'blocked') return { tone: 'err', text: 'Blocked. Allow notifications for this site in the browser’s site settings.' };
    if (deviceEnabledFor(u().id)) return { tone: 'ok', text: 'On for this device.' };
    return { tone: 'muted', text: 'Off for this device.' };
  };
  const body = () => {
    const st = status();
    const on_ = deviceEnabledFor(u().id);
    return html`<form class="form" data-mynotif>
      <p class="small muted" style="margin:0">The bell in the top bar always records every notification. Choose where else you want to hear about your tasks.
        Each process step can also turn email or push off for that step.</p>
      <fieldset><legend>${icon('envelope-simple')} Email</legend>
        <label class="check"><input type="checkbox" name="notifyEmail" ${u().notifyEmail !== false ? raw('checked') : ''} ${s.channels?.email === false ? raw('disabled') : ''}> Email me about my tasks (reminders, reviews, send-backs, daily digest)</label>
        ${s.channels?.email === false ? html`<small class="help">Email is switched off for everyone by an Admin.</small>` : html`<small class="help">Sent to ${u().email || '—'}</small>`}
      </fieldset>
      <fieldset><legend>${icon('device-mobile')} Push notifications</legend>
        <label class="check"><input type="checkbox" name="notifyPush" ${u().notifyPush !== false ? raw('checked') : ''} ${s.channels?.push === false ? raw('disabled') : ''}> Send push notifications to my devices</label>
        ${s.channels?.push === false ? html`<small class="help">Push is switched off for everyone by an Admin.</small>` : ''}
        <div class="row mt16" style="align-items:center;gap:8px">
          <span class="badge ${st.tone === 'ok' ? 'tone-green' : st.tone === 'err' ? 'tone-red' : ''}">${st.text}</span>
          <span class="spacer"></span>
          ${on_ ? html`<button type="button" class="btn sm ghost" data-act="push-test">${icon('paper-plane-tilt')} Send test</button>
            <button type="button" class="btn sm ghost" data-act="push-off">Turn off on this device</button>`
            : pushPermission() !== 'unsupported' && pushPermission() !== 'blocked' ? html`<button type="button" class="btn sm primary" data-act="push-on">${icon('bell-ringing')} Turn on for this device</button>` : ''}
        </div>
        ${CONFIG.mode === 'demo' ? html`<small class="help mt16" style="display:block">Demo mode: push appears when a notification arrives for you while this tab is in the background – e.g. another tab, signed in as someone else, sends you a task for review.</small>` : ''}
      </fieldset>
    </form>`;
  };
  openModal({
    title: 'My notifications', body: body(),
    actions: [{ label: 'Close' }, {
      label: 'Save', kind: 'primary', onClick: async (close, root) => {
        const f = root.querySelector('form');
        const patch = { notifyEmail: f.notifyEmail.checked, notifyPush: f.notifyPush.checked };
        if (patch.notifyEmail !== (u().notifyEmail !== false) || patch.notifyPush !== (u().notifyPush !== false)) await db.patch('users', u().id, patch);
        toast('Notification preferences saved');
      },
    }],
    onMount(root) {
      const repaint = () => { const f = root.querySelector('[data-mynotif]'); const tmp = document.createElement('div'); mount(tmp, body()); f.replaceWith(tmp.firstElementChild); };
      on(root, 'click', '[data-act=push-on]', async () => { try { await enablePush(u()); toast('Push notifications are on for this device'); } catch (e) { errorToast(e); } repaint(); });
      on(root, 'click', '[data-act=push-off]', async () => { try { await disablePush(); toast('Push turned off for this device'); } catch (e) { errorToast(e); } repaint(); });
      on(root, 'click', '[data-act=push-test]', async () => { try { await testPush(u()); toast('Test sent'); } catch (e) { errorToast(e); } });
    },
  });
}

async function boot() {
  const app = $('#app');
  await startAuth(app);
  mount(app, html`
    <a class="skip-link" href="#main" data-act="skip">Skip to content</a>
    <aside id="nav" class="sidebar"></aside>
    <div class="shell">
      <header class="topbar">
        <button class="icon-btn menu" data-act="menu" aria-label="Open menu">${icon('list')}</button>
        <div class="top-title">${icon('calendar-blank')} <b>${todayLabel()}</b></div>
        <div class="top-tools"><span id="theme-tgl"></span><div id="bell"></div></div>
      </header>
      <main id="main" tabindex="-1"></main>
    </div>
    <div class="scrim" data-act="menu"></div>`);
  on(document.body, 'click', '[data-act=skip]', e => { e.preventDefault(); $('#main').focus(); });
  on(document.body, 'click', '[data-act=theme]', () => setTheme(currentTheme() === 'dark' ? 'light' : 'dark'));
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    const p = $('.bell-pop'); if (p && !p.hidden) { p.hidden = true; $('[data-act=bell]')?.focus(); }
    if (document.body.classList.contains('nav-open')) document.body.classList.remove('nav-open');
  });

  on(document.body, 'click', '[data-act=signout]', () => signOutUser());
  on(document.body, 'click', '[data-act=my-notif]', () => myNotifications());
  registerSW();
  watchNotifications(() => session.user, toast);
  on(document.body, 'click', '[data-act=menu]', () => document.body.classList.toggle('nav-open'));
  on(document.body, 'click', '[data-act=bell]', e => { e.stopPropagation(); const p = $('.bell-pop'); p.hidden = !p.hidden; });
  on(document.body, 'click', '[data-act=readall]', async e => {
    e.stopPropagation();
    const mine = db.where('notifications', n => n.userId === session.user.id && !n.read);
    await db.batch(mine.map(n => ({ col: 'notifications', doc: { ...n, read: true } })));
  });
  on(document.body, 'click', '[data-nid]', async (e, a) => { const n = db.get('notifications', a.dataset.nid); if (n && !n.read) await db.patch('notifications', n.id, { read: true }); $('.bell-pop').hidden = true; });
  document.addEventListener('click', e => { const p = $('.bell-pop'); if (p && !p.hidden && !e.target.closest('#bell')) p.hidden = true; });

  db.on(cols => {
    if (cols.has('users')) { const u = db.get('users', session.user.id); if (u) session.user = u; }
    renderNav();
    if (busy()) { pending = true; return; }
    rerender();
  });
  $('#main').addEventListener('focusout', () => setTimeout(() => { if (pending && !busy()) rerender(); }, 250));
  window.addEventListener('hashchange', route);
  route();
}

boot().catch(e => { console.error(e); document.body.innerHTML = `<pre style="padding:24px">${esc(e.stack || e.message)}</pre>`; });
