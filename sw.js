const CACHE_VERSION = 'kitab-qiyas-pwa-v2-offline';
const STATIC_CACHE = `${CACHE_VERSION}-static`;
const RUNTIME_CACHE = `${CACHE_VERSION}-runtime`;

const APP_SHELL = [
  './',
  './index.html',
  './manifest.json',
  './qiyas.css',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png'
];

const EXTERNAL_PRECACHE = [
  'https://fonts.googleapis.com/css2?family=Amiri:ital,wght@0,400;0,700;1,400&family=Inter:wght@400;500;600;700&display=swap'
];

const CACHEABLE_CDN_HOSTS = new Set([
  'fonts.googleapis.com',
  'fonts.gstatic.com'
]);

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const staticCache = await caches.open(STATIC_CACHE);
    await staticCache.addAll(APP_SHELL);

    const runtimeCache = await caches.open(RUNTIME_CACHE);
    await Promise.allSettled(
      EXTERNAL_PRECACHE.map(async (url) => {
        try {
          const req = new Request(url, { mode: 'cors' });
          const res = await fetch(req);
          if (res && (res.ok || res.type === 'opaque')) {
            await runtimeCache.put(url, res);
          }
        } catch (err) {
          try {
            const opaqueRes = await fetch(new Request(url, { mode: 'no-cors' }));
            if (opaqueRes) await runtimeCache.put(url, opaqueRes);
          } catch (_) {
            // Abaikan jika sedang offline saat install
          }
        }
      })
    );
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter((k) => k.startsWith('kitab-qiyas-pwa-') && k !== STATIC_CACHE && k !== RUNTIME_CACHE)
        .map((k) => caches.delete(k))
    );
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // 1. Navigasi dokumen: Network-First agar pembaruan cepat tampil, fallback ke cache saat offline
  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const fresh = await fetch(request);
        if (fresh && fresh.ok) {
          const cache = await caches.open(STATIC_CACHE);
          cache.put('./index.html', fresh.clone());
        }
        return fresh;
      } catch (_) {
        const cached = await caches.match('./index.html') || await caches.match('./');
        return cached || new Response('Offline — buka kembali saat terhubung internet.', {
          status: 503,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' }
        });
      }
    })());
    return;
  }

  // 2. Aset same-origin: Stale-While-Revalidate
  if (url.origin === self.location.origin) {
    event.respondWith((async () => {
      const cache = await caches.open(STATIC_CACHE);
      const cached = await cache.match(request);
      const networkPromise = fetch(request).then((res) => {
        if (res && res.ok) cache.put(request, res.clone());
        return res;
      }).catch(() => cached);
      return cached || networkPromise;
    })());
    return;
  }

  // 3. Aset CDN (Google Fonts): Cache-First dengan pengisian latar belakang
  if (CACHEABLE_CDN_HOSTS.has(url.hostname)) {
    event.respondWith((async () => {
      const cache = await caches.open(RUNTIME_CACHE);
      const cached = await cache.match(request, { ignoreVary: true });
      if (cached) return cached;
      try {
        const res = await fetch(request);
        if (res && (res.ok || res.type === 'opaque')) {
          cache.put(request, res.clone());
        }
        return res;
      } catch (_) {
        return new Response('', { status: 504 });
      }
    })());
  }
});
