// Offline from the home screen: the page's own files come from the network when there is one and from the cache
// when not; the engines, which never change under their versioned folders, straight from the cache. The net is
// cached by the page itself (local/backend.js), so the worker leaves it alone.
const cacheName = 'chess-ladder-page-v1';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== location.origin || url.pathname.includes('/model/')) return;
  event.respondWith((async () => {
    const cache = await caches.open(cacheName);
    if (url.pathname.includes('/vendor/ort-') || url.pathname.includes('/vendor/stockfish-')) {
      const hit = await cache.match(event.request);
      if (hit) return hit;
    }
    try {
      // GitHub Pages lets browsers keep files for 10 minutes; asking again gets an update at once.
      const response = await fetch(event.request, { cache: 'no-cache' });
      if (response.ok) await cache.put(event.request, response.clone());
      return response;
    } catch (error) {
      const hit = await cache.match(event.request, { ignoreSearch: true });
      if (hit) return hit;
      throw error;
    }
  })());
});
