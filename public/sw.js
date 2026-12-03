// ComplianceDesk service worker – shows push notifications and opens the right task on click.
// Production: Firebase Cloud Messaging delivers data messages { title, body, link, tag, force }.
// Demo mode: the page calls registration.showNotification() directly (no server involved).
// Kept dependency-free on purpose: no Firebase SDK is loaded here.

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

self.addEventListener('push', event => {
  let p = {};
  try { p = event.data ? event.data.json() : {}; } catch { p = { body: event.data ? event.data.text() : '' }; }
  const d = p.data || p.notification || p;
  event.waitUntil((async () => {
    // If the app is open and visible, it already shows an in-app toast and updates the bell.
    if (d.force !== '1') {
      const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      if (wins.some(w => w.visibilityState === 'visible')) return;
    }
    await self.registration.showNotification(d.title || 'ComplianceDesk', {
      body: d.body || '',
      icon: 'assets/logo.png',
      badge: 'assets/logo.png',
      tag: d.tag || undefined,
      renotify: !!d.tag,
      data: { link: d.link || '' },
    });
  })());
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const link = event.notification.data?.link || '';
  const url = new URL(link.startsWith('#') ? `./${link}` : (link || './'), self.registration.scope).href;
  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const win = wins.find(w => w.url.startsWith(self.registration.scope));
    if (win) { await win.focus(); if ('navigate' in win) { try { await win.navigate(url); } catch { /* cross-origin guard */ } } return; }
    await self.clients.openWindow(url);
  })());
});
