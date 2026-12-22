const CACHE = 'mastudio-v2-shell';
const SHELL = ['./', './index.html', './manifest.webmanifest', './icon.svg', './icon-192.png', './icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  const u = new URL(e.request.url);
  if (e.request.mode === 'navigate' || u.pathname.endsWith('index.html') || u.pathname.endsWith('/')) {
    e.respondWith(
      caches.match(e.request).then((cached) => {
        const net = fetch(e.request)
          .then((r) => {
            if (r && r.ok) {
              const cl = r.clone();
              caches.open(CACHE).then((c) => c.put(e.request, cl));
            }
            return r;
          })
          .catch(() => cached || caches.match('./index.html') || caches.match('./'));
        return cached || net;
      })
    );
    return;
  }
  if (
    u.origin === location.origin ||
    u.hostname === 'cdn.jsdelivr.net' ||
    u.hostname === 'fastly.jsdelivr.net' ||
    u.hostname === 'unpkg.com'
  ) {
    e.respondWith(
      caches.match(e.request).then((cached) => {
        const netFetch = fetch(e.request)
          .then((r) => {
            if (r && r.ok) {
              const cl = r.clone();
              caches.open(CACHE).then((c) => c.put(e.request, cl));
            }
            return r;
          })
          .catch(() => cached);
        return cached || netFetch;
      })
    );
  }
});
