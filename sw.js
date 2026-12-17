// Service worker: keeps the app shell available offline and lets Chrome install the app.
// Data requests to the Apps Script API are never cached.
// After changing any app file, bump VERSION so phones pick up the new code.
const VERSION = 'v1';
const CACHE = 'monthly-finance-' + VERSION;
const SHELL = ['./', 'index.html', 'css/app.css', 'js/app.js', 'manifest.webmanifest',
               'icons/finance-icon-192.png', 'icons/finance-icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Network first (always the latest code when online), cache as fallback when offline.
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(
    fetch(e.request)
      .then(res => { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return res; })
      .catch(() => caches.match(e.request, { ignoreSearch: true }))
  );
});
