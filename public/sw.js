const CACHE = 'luma-shell-v1';
const ASSETS = [];
self.addEventListener('install', event => event.waitUntil((async () => {
  const cache = await caches.open(CACHE);
  await cache.addAll(ASSETS);
  await self.skipWaiting();
})()));
self.addEventListener('activate', event => event.waitUntil((async () => {
  for (const key of await caches.keys()) if (key.startsWith('luma-shell-') && key !== CACHE) await caches.delete(key);
  await self.clients.claim();
})()));
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin || event.request.method !== 'GET' || !(url.pathname === '/' || url.pathname === '/index.html' || url.pathname.startsWith('/assets/') || /^\/(icon[^/]*\.(png|svg)|apple-touch-icon(?:-[^/]*)?\.png|manifest\.webmanifest)$/.test(url.pathname))) return;
  event.respondWith((async () => {
    try {
      const response = await fetch(event.request);
      if (response.ok) {
        const cache = await caches.open(CACHE);
        await cache.put(event.request, response.clone());
      }
      return response;
    } catch {
      const cached = await caches.match(event.request);
      return cached || (event.request.mode === 'navigate' ? await caches.match('/') : undefined) || Response.error();
    }
  })());
});
