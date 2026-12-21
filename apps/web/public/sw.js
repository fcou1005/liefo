// Liefo service worker: network first, cache as offline fallback for the app shell.
// Scope is the Pages sub-path (registered from main.tsx with the Vite base).
const CACHE = 'liefo-v2';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

// Every deploy brings new hashed files under assets/; without a limit the cache on a driver's phone only grows.
// Keys come back in the order they were added, so the oldest go first.
const MAX_ASSETS = 60;
function trim(cache) {
  return cache.keys().then((keys) => {
    const assets = keys.filter((k) => new URL(k.url).pathname.includes('/assets/'));
    return Promise.all(assets.slice(0, Math.max(0, assets.length - MAX_ASSETS)).map((k) => cache.delete(k)));
  });
}

// map tiles stored for a dead spot (D-865): network first, the stored copy when offline
const TILES = 'liefo-tiles-v1';
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method === 'GET' && new URL(req.url).hostname === 'tiles.openfreemap.org') {
    event.respondWith(fetch(req).catch(() => caches.open(TILES).then((c) => c.match(req.url)).then((hit) => hit || Response.error())));
    return;
  }
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches
            .open(CACHE)
            .then((c) => c.put(req, copy).then(() => (req.mode === 'navigate' ? trim(c) : undefined)))
            .catch(() => undefined);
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
  // a number on the app icon for messages (D-460), where the phone has it (iPhone as a home screen web app): how many
  // Liefo notifications are shown; the app sets the exact number when it opens (D-443)
  const badge = () =>
    data.badge && self.navigator && typeof self.navigator.setAppBadge === 'function'
      ? self.registration
          .getNotifications()
          .then((list) => self.navigator.setAppBadge(Math.max(1, list.length)))
          .catch(() => undefined)
      : undefined;
  event.waitUntil(
    self.registration.showNotification(data.title || 'Liefo', {
      body: data.body || '',
      tag: data.tag || 'liefo',
      renotify: true,
      requireInteraction: true,
      icon: 'icons/icon-192.png',
      badge: 'icons/icon-192.png',
      vibrate: [300, 120, 300],
      // buttons on the push (D-164), e.g. "Übernehmen" for an open shift; each opens the app with its own link
      actions: (Array.isArray(data.actions) ? data.actions : []).slice(0, 2).map((a) => ({ action: String(a.action), title: String(a.title) })),
      data: {
        url: data.url || `${self.registration.scope}#/driver?live=1`,
        actions: Object.fromEntries((Array.isArray(data.actions) ? data.actions : []).map((a) => [String(a.action), String(a.url)])),
      },
    }).then(badge),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const d = event.notification.data || {};
  const action = event.action && d.actions ? d.actions[event.action] : null;
  const url = action || d.url || `${self.registration.scope}#/driver?live=1`;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      // focus an open tab of the same page (driver app, tracking, console), else open one; a button's link is
      // loaded into that tab, so the app sees what was tapped (D-164)
      const page = (url.split('#')[1] || '/driver').split('?')[0];
      for (const c of list) {
        if (!c.url.startsWith(self.registration.scope) || !c.url.includes(page)) continue;
        if (action && 'navigate' in c) return c.navigate(url).then((w) => (w || c).focus()).catch(() => self.clients.openWindow(url));
        return c.focus();
      }
      return self.clients.openWindow(url);
    }),
  );
});
