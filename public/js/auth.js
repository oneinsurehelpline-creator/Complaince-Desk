// Authentication. Demo: pick a sample user. Production: Google sign-in or email link via Firebase Auth;
// access requires an active profile in `users/{email}` created by an Admin.
import { CONFIG } from './config.js';
import { db, initData, initDemoEarly } from './data.js';
import { accessExpired } from './shared/defaults.js';
import { todayIST, fmt } from './shared/dates.js';

export const session = { user: null };
const SS = 'cdesk:demoUser';
const e = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function shell(inner) {
  return `<div class="login-wrap">
    <section class="login-brand" aria-label="About ComplianceDesk">
      <img class="lb-logo" src="assets/logo-wordmark.png" alt="OneInsure" width="187" height="32">
      <div>
        <h2>Every obligation. Every deadline. <span>Every proof.</span></h2>
        <p>ComplianceDesk turns each statutory filing into a step-by-step process with owners, reviewers and reminders – so nothing slips past a due date.</p>
      </div>
      <ul class="lb-points">
        <li><i class="ph ph-calendar-check"></i><span><b>Never miss a due date</b>Cycles, deadlines and holidays are worked out for you.</span></li>
        <li><i class="ph ph-seal-check"></i><span><b>Maker–checker built in</b>Every filing reviewed, every change on the audit trail.</span></li>
        <li><i class="ph ph-bell-ringing"></i><span><b>Reminders that escalate</b>Email and push, from T–15 to the CFO.</span></li>
      </ul>
    </section>
    <main class="login-side"><div class="login-card">
      <div class="eyebrow">OneInsure Compliance</div>
      <h1>Sign in to ComplianceDesk</h1>
      <p class="muted">${CONFIG.mode === 'demo' ? 'Pick a sample user to explore.' : 'Use your OneInsure work account.'}</p>
      ${inner}
    </div></main>
  </div>`;
}

/** Resolves once a user is signed in and data is loaded. */
export async function startAuth(root) {
  if (CONFIG.mode === 'demo') return demoLogin(root);
  return firebaseLogin(root);
}

async function demoLogin(root) {
  await initDemoEarly();
  // Demo convenience (e.g. training links / automated checks): ?as=<userId>
  const as = new URLSearchParams(location.search).get('as');
  if (as && db.get('users', as)) sessionStorage.setItem(SS, as);
  const saved = sessionStorage.getItem(SS);
  const u = saved && db.get('users', saved);
  if (u && u.active !== false && !accessExpired(u, todayIST())) { session.user = u; return; }
  return new Promise(resolve => {
    const users = db.all('users').filter(x => x.active !== false).sort((a, b) => (!!a.external - !!b.external) || a.name.localeCompare(b.name));
    const roleTxt = r => ({ admin: 'Admin', lead: 'Team Lead', member: 'Member', reviewer: 'Reviewer', viewer: 'Viewer' }[r] || r);
    root.innerHTML = shell(`
      <div class="demo-note"><i class="ph ph-flask"></i><div><b>Demo mode.</b> Data stays in this browser. Sign in as any sample user to see their view.</div></div>
      <div class="login-users">${users.map(x => `
        <button class="login-user" data-id="${e(x.id)}" ${accessExpired(x, todayIST()) ? 'disabled title="Access ended"' : ''}>
          <span class="avatar">${e(x.name.split(' ').map(p => p[0]).join('').slice(0, 2))}</span>
          <span><b>${e(x.name)}${x.external ? ` <span class="badge tone-amber">External · ${e(x.organisation || '')}</span>` : ''}</b><small>${e(x.title || '')}${x.title ? ' · ' : ''}${e((x.roles || []).map(roleTxt).join(', '))}${accessExpired(x, todayIST()) ? ' · access ended ' + e(fmt(x.accessUntil)) : ''}</small></span>
        </button>`).join('')}
      </div>`);
    root.querySelectorAll('.login-user').forEach(b => b.onclick = () => {
      const user = db.get('users', b.dataset.id);
      sessionStorage.setItem(SS, user.id);
      session.user = user; resolve();
    });
  });
}

async function firebaseLogin(root) {
  const fb = await import('./firebase.js');
  try { await fb.completeEmailLink(); } catch (err) { console.warn(err); }
  return new Promise(resolve => {
    let done = false;
    fb.onAuth(async fbUser => {
      if (done) return;
      if (!fbUser) {
        root.innerHTML = shell(`
          <button class="btn primary block" id="g"><i class="ph ph-google-logo"></i> Sign in with Google</button>
          <div class="or"><span>or</span></div>
          <form id="ef" class="form"><label class="fld"><span>Work email</span><input type="email" name="email" required placeholder="name@oneinsure.com"></label>
          <button class="btn ghost block">Email me a sign-in link</button></form>
          <p class="muted small" id="msg"></p>`);
        root.querySelector('#g').onclick = () => fb.googleSignIn().catch(err => (root.querySelector('#msg').textContent = err.message));
        root.querySelector('#ef').onsubmit = async ev => {
          ev.preventDefault();
          const email = new FormData(ev.target).get('email');
          try { await fb.emailLinkSignIn(email); root.querySelector('#msg').textContent = `Sign-in link sent to ${email}. Open it on this device.`; }
          catch (err) { root.querySelector('#msg').textContent = err.message; }
        };
        return;
      }
      const profile = await fb.loadProfile(fbUser.email).catch(() => null);
      if (profile && profile.active !== false && accessExpired(profile, todayIST())) {
        root.innerHTML = shell(`<p><b>${e(fbUser.email)}</b>: your access to ComplianceDesk ended on ${e(fmt(profile.accessUntil))}.</p>
          <p class="muted">Ask your OneInsure contact to extend it.</p><button class="btn ghost" id="lo">Sign out</button>`);
        root.querySelector('#lo').onclick = () => fb.logout();
        return;
      }
      if (!profile || profile.active === false) {
        root.innerHTML = shell(`<p><b>${e(fbUser.email)}</b> does not have access to ComplianceDesk yet.</p>
          <p class="muted">Ask an Admin to add you under Admin → Users.</p><button class="btn ghost" id="lo">Sign out</button>`);
        root.querySelector('#lo').onclick = () => fb.logout();
        return;
      }
      done = true;
      session.user = profile;
      root.innerHTML = shell('<p class="muted">Loading…</p>');
      await initData(profile);
      session.user = db.get('users', profile.id) || profile;
      resolve();
    });
  });
}

export async function signOutUser() {
  if (CONFIG.mode === 'demo') { sessionStorage.removeItem(SS); location.hash = ''; location.reload(); return; }
  const fb = await import('./firebase.js');
  await fb.logout(); location.hash = ''; location.reload();
}
