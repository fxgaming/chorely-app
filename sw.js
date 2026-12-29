// Offline cache for the app shell. Bump CACHE when app files change.
const PREFIX = 'chorely-';
const CACHE = PREFIX + 'v2';
const FILES = ['./', './index.html', './styles.css', './ui.js', './core.js', './store.js', './library.js', './config.js', './manifest.webmanifest',
  './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png', './icons/maskable-512.png'];
const scope = () => self.registration.scope;
const OWN = () => new Set(FILES.map((f) => new URL(f, scope()).href));

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});
// Only remove this app's old caches; other apps on the same origin keep theirs.
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith(PREFIX) && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
// Network first, cache as the offline fallback. Only this app's own files are handled or cached;
// every other request (other paths on the origin, other origins, non-GET) goes straight to the network.
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  url.search = '';
  url.hash = '';
  if (!OWN().has(url.href)) return;
  e.respondWith(
    fetch(req).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(url.href, copy)); }
      return res;
    }).catch(() => caches.match(url.href).then((r) => r || (req.mode === 'navigate' ? caches.match(new URL('./index.html', scope()).href) : undefined)).then((r) => r || Response.error()))
  );
});
