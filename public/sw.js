// Hack Yap service worker: push notifications + opening the right chat when one is tapped.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { title: 'Hack Yap', body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(d.title || 'Hack Yap', {
    body: d.body || '',
    icon: d.icon || '/icons/icon-192.png',
    badge: '/icons/badge-96.png',
    tag: d.tag,
    renotify: !!d.renotify,
    requireInteraction: !!d.urgent,
    vibrate: d.urgent ? [120, 60, 120, 60, 200] : [80],
    data: { url: d.url || '/app' },
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL(e.notification.data?.url || '/app', self.location.origin).href;
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const app = wins.find((w) => new URL(w.url).pathname === '/app');
    if (app) { await app.focus(); app.postMessage({ t: 'open', url }); return; }
    await self.clients.openWindow(url);
  })());
});
