// Production adapter: Firebase Auth + Firestore + Storage (modular SDK from the official CDN).
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import {
  getFirestore, collection, onSnapshot, doc, getDoc, setDoc, deleteDoc, writeBatch, query, where, orderBy, limit,
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import {
  getAuth, GoogleAuthProvider, signInWithPopup, sendSignInLinkToEmail, isSignInWithEmailLink,
  signInWithEmailLink, onAuthStateChanged, signOut,
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import { getStorage, ref, uploadBytes, getDownloadURL } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-storage.js';
import { CONFIG } from './config.js';
import { db, COLLECTIONS } from './data.js';

const app = initializeApp(CONFIG.firebase);
export const fs = getFirestore(app);
export const auth = getAuth(app);
export const storage = getStorage(app);

// ------------------------------------------------------------------ auth
export function onAuth(cb) { return onAuthStateChanged(auth, cb); }
export async function googleSignIn() { await signInWithPopup(auth, new GoogleAuthProvider()); }
export async function emailLinkSignIn(email) {
  await sendSignInLinkToEmail(auth, email, { url: location.origin + location.pathname + location.hash, handleCodeInApp: true });
  try { localStorage.setItem('cdesk:emailForSignIn', email); } catch { /* ignore */ }
}
export async function completeEmailLink() {
  if (!isSignInWithEmailLink(auth, location.href)) return false;
  let email = null;
  try { email = localStorage.getItem('cdesk:emailForSignIn'); } catch { /* ignore */ }
  if (!email) email = prompt('Confirm your email address to finish signing in');
  if (!email) return false;
  await signInWithEmailLink(auth, email, location.href);
  try { localStorage.removeItem('cdesk:emailForSignIn'); } catch { /* ignore */ }
  history.replaceState(null, '', location.pathname + location.hash);
  return true;
}
export async function logout() { await signOut(auth); }
/** User profile documents are keyed by lower-case email. */
export async function loadProfile(email) {
  const snap = await getDoc(doc(fs, 'users', email.toLowerCase()));
  return snap.exists() ? { id: snap.id, ...snap.data() } : null;
}

// ------------------------------------------------------------------ files
export async function uploadToStorage(path, file) {
  const r = ref(storage, path);
  await uploadBytes(r, file, { contentType: file.type || 'application/octet-stream' });
  return await getDownloadURL(r);
}

// ------------------------------------------------------------------ push (Firebase Cloud Messaging)
// The device token is stored in pushTokens/{token}; the sendPush Cloud Function reads it with the
// Admin SDK. Tokens are never loaded into the browser cache.
async function messaging() {
  const m = await import('https://www.gstatic.com/firebasejs/10.12.2/firebase-messaging.js');
  if (!(await m.isSupported())) throw new Error('This browser does not support push notifications.');
  return { m, messaging: m.getMessaging(app) };
}
export async function registerPushToken(reg, userId) {
  const { m, messaging: msg } = await messaging();
  const token = await m.getToken(msg, { vapidKey: CONFIG.firebase.vapidKey, serviceWorkerRegistration: reg });
  if (!token) throw new Error('Could not get a push token for this device.');
  await setDoc(doc(fs, 'pushTokens', token), { userId, token, ua: navigator.userAgent.slice(0, 200), at: new Date().toISOString() });
  try { localStorage.setItem('cdesk:pushToken', token); } catch { /* ignore */ }
}
export async function unregisterPushToken() {
  let token = null;
  try { token = localStorage.getItem('cdesk:pushToken'); localStorage.removeItem('cdesk:pushToken'); } catch { /* ignore */ }
  if (token) { try { await deleteDoc(doc(fs, 'pushTokens', token)); } catch (e) { console.warn(e); } }
  try { const { m, messaging: msg } = await messaging(); await m.deleteToken(msg); } catch { /* ignore */ }
}

// ------------------------------------------------------------------ data adapter
/**
 * External users (auditors, consultants…) never list whole collections – the security rules
 * forbid it. They load only: their tasks (as owner or reviewer), comments/files shared with them,
 * and the single cycle / obligation / prerequisite-task documents those tasks point to.
 */
async function initExternal(user) {
  const me = user.id;
  const live = (q, onDocs) => new Promise(resolve => {
    let first = true;
    onSnapshot(q, snap => { onDocs(snap); if (first) { first = false; resolve(); } },
      err => { console.warn('External view:', err.message); if (first) { first = false; resolve(); } });
  });
  const fetched = new Set();
  const fetchDoc = async (col, id) => {
    const key = `${col}/${id}`;
    if (!id || fetched.has(key)) return;
    fetched.add(key);
    try { const s = await getDoc(doc(fs, col, id)); if (s.exists()) db._remote(col, s.id, { id: s.id, ...s.data() }); } catch (e) { console.warn(key, e.message); }
  };
  // Tasks come from two queries; keep a task while either query still returns it.
  const byQuery = { owner: new Set(), reviewer: new Set() };
  const onTasks = which => snap => {
    snap.docChanges().forEach(ch => {
      const d = { id: ch.doc.id, ...ch.doc.data() };
      if (ch.type === 'removed') {
        byQuery[which].delete(d.id);
        if (!byQuery.owner.has(d.id) && !byQuery.reviewer.has(d.id)) db._remote('tasks', d.id, null);
      } else {
        byQuery[which].add(d.id);
        db._remote('tasks', d.id, d);
        fetchDoc('instances', d.instanceId); fetchDoc('obligations', d.obligationId);
        (d.deps || []).forEach(id => { if (!byQuery.owner.has(id) && !byQuery.reviewer.has(id)) { fetched.delete(`tasks/${id}`); fetchDoc('tasks', id); } });
      }
    });
  };
  const sync = col => snap => snap.docChanges().forEach(ch => db._remote(col, ch.doc.id, ch.type === 'removed' ? null : { id: ch.doc.id, ...ch.doc.data() }));
  await Promise.all([
    live(collection(fs, 'users'), sync('users')),
    live(collection(fs, 'settings'), sync('settings')),
    live(query(collection(fs, 'notifications'), where('userId', '==', me), orderBy('at', 'desc'), limit(200)), sync('notifications')),
    live(query(collection(fs, 'tasks'), where('ownerId', '==', me)), onTasks('owner')),
    live(query(collection(fs, 'tasks'), where('reviewerId', '==', me)), onTasks('reviewer')),
    live(query(collection(fs, 'comments'), where('visibleTo', 'array-contains', me)), sync('comments')),
    live(query(collection(fs, 'files'), where('visibleTo', 'array-contains', me)), sync('files')),
  ]);
}

export const firebaseAdapter = {
  async init(user) {
    if (user?.external) return initExternal(user);
    const isAdmin = user?.roles?.includes('admin');
    const queries = {
      notifications: query(collection(fs, 'notifications'), where('userId', '==', user.id), orderBy('at', 'desc'), limit(200)),
      audit: query(collection(fs, 'audit'), orderBy('at', 'desc'), limit(1500)),
      reminderLog: query(collection(fs, 'reminderLog'), orderBy('at', 'desc'), limit(1000)),
      outbox: query(collection(fs, 'outbox'), orderBy('at', 'desc'), limit(300)),
    };
    const cols = COLLECTIONS.filter(c => isAdmin || !['outbox'].includes(c));
    await Promise.all(cols.map(c => new Promise((resolve) => {
      let first = true;
      onSnapshot(queries[c] || collection(fs, c), snap => {
        if (first) { db._replace(c, snap.docs.map(d => ({ id: d.id, ...d.data() }))); first = false; resolve(); return; }
        snap.docChanges().forEach(ch => db._remote(c, ch.doc.id, ch.type === 'removed' ? null : { id: ch.doc.id, ...ch.doc.data() }));
      }, err => { console.warn(`Cannot read ${c}:`, err.message); if (first) { first = false; resolve(); } });
    })));
  },
  async write(writes) {
    for (let i = 0; i < writes.length; i += 450) {
      const b = writeBatch(fs);
      writes.slice(i, i + 450).forEach(w => {
        const r = doc(fs, w.col, w.id);
        if (w.doc) b.set(r, w.doc); else b.delete(r);
      });
      await b.commit();
    }
  },
  async reset() { /* never in production */ },
};
