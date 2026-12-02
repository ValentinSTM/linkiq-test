/* App-shell cache. Live RF data (/api) is never cached: it always needs the network. */
const VERSION = 'linkiq-test-shell-v41';
const SHELL = ['./', 'index.html', 'styles.css', 'i18n.js', 'vvs.js', 'vvstext.js', 'lcd.js', 'engine.js', 'office.js', 'app.js', 'manifest.webmanifest', 'splash.jpg',
  'vendor/leaflet.js', 'vendor/leaflet.css', 'vendor/jsQR.js', 'vendor/qrcode.js', 'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.includes('/api/')) return;
  // Network first so a new deployment reaches the phones immediately; cache when offline.
  e.respondWith(
    fetch(e.request).then((res) => {
      const copy = res.clone();
      caches.open(VERSION).then((c) => c.put(e.request, copy));
      return res;
    }).catch(() => caches.match(e.request).then((hit) => hit || caches.match('index.html')))
  );
});

// Reports for the office: sent when the network is back, even with the app closed (Background Sync).
const DB = 'linkiq-test';
importScripts('office.js');
self.addEventListener('sync', (e) => {
  if (e.tag !== 'linkiq-office') return;
  e.waitUntil(self.LinkIQOffice.flush({ dbName: DB }).then(async (r) => {
    for (const c of await self.clients.matchAll({ includeUncontrolled: true })) c.postMessage({ liq: 'office', r });
    if (r.pending) throw new Error('waiting for the network');   // Chrome tries again later
  }));
});
