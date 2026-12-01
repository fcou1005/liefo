// Liefo service worker: network first, cache as offline fallback for the app shell.
// Scope is the Pages sub-path (registered from main.tsx with the Vite base).
const CACHE = 'liefo-v2';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req).then((hit) => hit || Response.error())),
  );
});

// Web Push for drivers in live mode (M7). The payload is encrypted by the Edge Function (RFC 8291).
self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: 'Liefo', body: event.data ? event.data.text() : '' };
  }
  event.waitUntil(
    self.registration.showNotification(data.title || 'Liefo', {
      body: data.body || '',
      tag: data.tag || 'liefo',
      renotify: true,
      requireInteraction: true,
      icon: 'icons/icon-192.png',
      badge: 'icons/icon-192.png',
      vibrate: [300, 120, 300],
      data: { url: data.url || `${self.registration.scope}#/driver?live=1` },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || `${self.registration.scope}#/driver?live=1`;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      // focus an open tab of the same page (driver app, tracking, console), else open one
      const page = (url.split('#')[1] || '/driver').split('?')[0];
      for (const c of list) {
        if (c.url.startsWith(self.registration.scope) && c.url.includes(page)) return c.focus();
      }
      return self.clients.openWindow(url);
    }),
  );
});
