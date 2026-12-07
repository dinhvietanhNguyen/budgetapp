// Service worker: makes the app open offline. Bump VERSION when you deploy changes.
const VERSION = 'v5';
const CACHE = `budget-${VERSION}`;
const SHELL = [
  './', 'index.html', 'styles.css', 'manifest.webmanifest',
  'js/app.js', 'js/theme.js', 'js/store.js', 'js/sync.js', 'js/config.js',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const sameOrigin = url.origin === self.location.origin;
  const isSdk = url.hostname === 'cdn.jsdelivr.net';
  if (!sameOrigin && !isSdk) return; // never cache Supabase API calls

  // Stale-while-revalidate: answer from cache instantly, refresh in the background.
  e.respondWith(
    caches.open(CACHE).then(async cache => {
      const cached = await cache.match(req, { ignoreSearch: sameOrigin });
      const network = fetch(req).then(res => {
        if (res.ok) cache.put(req, res.clone());
        return res;
      }).catch(async () => cached || (req.mode === 'navigate' && await cache.match('index.html')) || Response.error());
      return cached || network;
    })
  );
});
