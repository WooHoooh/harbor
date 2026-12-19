// Harbor service worker. Harbor is a local-only app served from 127.0.0.1; no HTTPS, so the
// worker registers because localhost is a secure context. API responses are never cached.
const CACHE = 'harbor-shell-v25';
const SHELL = ['/', '/index.html', '/manifest.webmanifest', '/styles.css', '/mobile.css', '/tree.css', '/fonts.css', '/upgrade.css', '/custom-select.css', '/redesign.css', '/mobile-fix.css', '/vanta-bg.css', '/audio-bg.css', '/lock.css', '/ui-refresh.css', '/overview-analytics.css', '/themes.css', '/polish.css', '/chat.css', '/icons.js', '/tree.js', '/vanta-bg.js', '/audio-bg.js', '/custom-select.js', '/lock.js', '/typing-guard.js', '/usage-chart-line.js', '/overview-analytics.js', '/chat-markdown.js', '/app.js', '/vendor/three.min.js', '/vendor/vanta.dots.min.js', '/harbor-mark.svg'];
const CORE = new Set(SHELL.filter((url) => url !== '/manifest.webmanifest'));
const STATIC = (p) => CORE.has(p) || p.startsWith('/icons/') || p.startsWith('/fonts/') || p.startsWith('/vendor/') || p === '/harbor-mark.svg' || p === '/manifest.webmanifest';
// Cache keys come from the requests above (no query string), so plain cache.match() is enough.

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // One by one: a single miss must not fail the whole install (addAll is atomic).
    for (const url of SHELL) {
      try {
        await cache.add(new Request(url, { cache: 'reload' }));
      } catch (error) {
        /* Skip; the next online load fills it in. */
      }
    }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  // /api/* keeps the server's no-store contract; the worker itself is never cached.
  if (url.pathname === '/sw.js' || url.pathname.startsWith('/api/')) return;

  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const response = await fetch(request, { cache: 'no-store' });
        if (response.ok) {
          const cache = await caches.open(CACHE);
          await cache.put('/index.html', response.clone());
        }
        return response;
      } catch (error) {
        const fallback = await caches.match('/index.html');
        return fallback || new Response('Harbor is offline and its app shell is not cached yet. Open Harbor while the server is running once.', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
      }
    })());
    return;
  }

  if (!STATIC(url.pathname)) return;
  // Network-first, cache as fallback: a changed app.js is picked up on the first reload instead
  // of after a stale-while-revalidate round trip.
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const response = await fetch(request);
      if (response.ok) cache.put(request, response.clone());
      return response;
    } catch (error) {
      return (await cache.match(request)) || Response.error();
    }
  })());
});