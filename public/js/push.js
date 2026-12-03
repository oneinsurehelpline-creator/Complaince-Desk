// Push notifications on this device.
//  • Registers the service worker (public/sw.js).
//  • Production: subscribes with Firebase Cloud Messaging and stores the device token in
//    pushTokens/{token}; the `sendPush` Cloud Function delivers every notification flagged push:true.
//  • Demo: shows a system notification straight from the page when a push-flagged notification
//    arrives for the signed-in user while the tab is in the background (e.g. from another tab).
import { CONFIG } from './config.js';
import { db } from './data.js';

let regPromise = null;

export const pushSupported = () => typeof window !== 'undefined' && 'Notification' in window && 'serviceWorker' in navigator && window.isSecureContext;

export function registerSW() {
  if (!pushSupported()) return Promise.resolve(null);
  if (!regPromise) regPromise = navigator.serviceWorker.register('sw.js').then(() => navigator.serviceWorker.ready).catch(e => { console.warn('Service worker not registered', e); return null; });
  return regPromise;
}

/** 'unsupported' | 'blocked' | 'default' (not asked yet) | 'granted' */
export function pushPermission() {
  if (!pushSupported()) return 'unsupported';
  return Notification.permission === 'denied' ? 'blocked' : Notification.permission;
}

const DEVICE_KEY = 'cdesk:pushDevice';
export function deviceEnabledFor(userId) {
  try { return pushPermission() === 'granted' && localStorage.getItem(DEVICE_KEY) === userId; } catch { return false; }
}

/** Ask for permission and register this device for the user. Must be called from a click. */
export async function enablePush(user) {
  if (!pushSupported()) throw new Error('This browser does not support push notifications (it needs HTTPS, or localhost).');
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('Notifications are blocked for this site. Allow them in the browser’s site settings and try again.');
  const reg = await registerSW();
  if (!reg) throw new Error('Could not start the service worker.');
  if (CONFIG.mode === 'firebase') {
    if (!CONFIG.firebase.vapidKey) throw new Error('Push is not configured yet: add the Web Push certificate key (vapidKey) to config.js.');
    const { registerPushToken } = await import('./firebase.js');
    await registerPushToken(reg, user.id);
  }
  try { localStorage.setItem(DEVICE_KEY, user.id); } catch { /* ignore */ }
}

export async function disablePush() {
  try { localStorage.removeItem(DEVICE_KEY); } catch { /* ignore */ }
  if (CONFIG.mode === 'firebase') {
    const reg = await registerSW();
    const { unregisterPushToken } = await import('./firebase.js');
    await unregisterPushToken(reg);
  }
}

export async function showSystemNotification({ title, body = '', link = '', tag }) {
  const reg = await registerSW();
  const opts = { body, icon: 'assets/logo.png', badge: 'assets/logo.png', tag, data: { link } };
  if (reg) return reg.showNotification(title, opts);
  const n = new Notification(title, opts);
  n.onclick = () => { window.focus(); if (link) location.hash = link; n.close(); };
}

/** Send a test push to the current user on every registered device. */
export async function testPush(user) {
  if (CONFIG.mode === 'firebase') {
    // Goes through the real path: notification doc → sendPush Cloud Function → FCM → service worker.
    await db.put('notifications', { id: db.newId('n_'), userId: user.id, title: 'Test notification', body: 'Push notifications work on this device.', link: '#/my', kind: 'test', read: false, at: new Date().toISOString(), push: true, force: true });
  } else {
    await showSystemNotification({ title: 'Test notification', body: 'Push notifications work on this device.', link: '#/my', tag: 'test' });
  }
}

/**
 * Watch for new notifications for this user. Visible tab → in-app toast.
 * Hidden tab in demo mode → system notification (in production FCM + sw.js handle that).
 */
export function watchNotifications(getUser, toast) {
  const seen = new Set(db.all('notifications').map(n => n.id));
  db.on(cols => {
    if (!cols.has('notifications')) return;
    const u = getUser();
    if (!u) return;
    for (const n of db.all('notifications')) {
      if (seen.has(n.id)) continue;
      seen.add(n.id);
      if (n.userId !== u.id || n.read || n.kind === 'test') continue;
      if (document.visibilityState === 'visible') { if (!n.hidden) toast(n.title, 'info'); continue; }
      if (CONFIG.mode === 'demo' && n.push && u.notifyPush !== false && deviceEnabledFor(u.id)) {
        showSystemNotification({ title: n.title, body: n.body || '', link: n.link || '', tag: n.taskId || n.id }).catch(() => {});
      }
    }
  });
}
