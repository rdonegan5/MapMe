// MapMe service worker: makes the site installable (so it can receive shares on Android) and lets the
// start page open without a connection. Everything is fetched fresh from the network first; only the
// page itself is kept as a fallback. Files carry ?v= stamps, so there is never a stale mix.
const CACHE = 'mapme-shell-v1';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put('./', copy));
          }
          return res;
        })
        .catch(() => caches.match('./').then((hit) => hit || Response.error())),
    );
    return;
  }
  // Same-site files: network first, cached copy if offline.
  e.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok && new URL(req.url).searchParams.has('v')) {
          const copy = res.clone();
          const url = new URL(req.url);
          caches.open(CACHE).then(async (c) => {
            await c.put(req, copy);
            // Drop copies of this file from older versions.
            for (const old of await c.keys()) {
              const o = new URL(old.url);
              if (o.pathname === url.pathname && o.search !== url.search) await c.delete(old);
            }
          });
        }
        return res;
      })
      .catch(() => caches.match(req).then((hit) => hit || Response.error())),
  );
});
