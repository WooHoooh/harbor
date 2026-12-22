

const CACHE = 'harbor-shell-v42';
const SHELL = ['/', '/index.html', '/manifest.webmanifest', '/styles.css', '/mobile.css', '/tree.css', '/fonts.css', '/upgrade.css', '/custom-select.css', '/redesign.css', '/mobile-fix.css', '/vanta-bg.css', '/audio-bg.css', '/lock.css', '/ui-refresh.css', '/overview-analytics.css', '/themes.css', '/polish.css', '/chat.css', '/icons.js', '/tree.js', '/vanta-bg.js', '/audio-bg.js', '/custom-select.js', '/lock.js', '/typing-guard.js', '/usage-chart-line.js', '/overview-analytics.js', '/chat-markdown.js', '/app.js', '/vendor/three.min.js', '/vendor/vanta.dots.min.js', '/harbor-mark.svg'];
const CORE = new Set(SHELL.filter((url) => url !== '/manifest.webmanifest'));
const STATIC = (p) => CORE.has(p) || p.startsWith('/icons/') || p.startsWith('/fonts/') || p.startsWith('/vendor/') || p === '/harbor-mark.svg' || p === '/manifest.webmanifest';


self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);

    for (const url of SHELL) {
      try {
        await cache.add(new Request(url, { cache: 'reload' }));
      } catch (error) {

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