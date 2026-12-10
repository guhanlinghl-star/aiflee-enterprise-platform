// sw —— 离线壳：缓存移动端静态与"今日待办"快照；网络优先、失败回缓存。
const CACHE = 'aiflee-m-v1';
const SHELL = ['/m', '/m/attendance', '/m/leave', '/m/approve', '/m/me', '/m/app.js', '/m/style.css', '/m/icon.svg', '/m/manifest.webmanifest'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  const isApi = url.pathname.startsWith('/api/platform/mobile/tasks');
  if (!isApi && !url.pathname.startsWith('/m')) return;
  e.respondWith((async () => {
    try {
      const fresh = await fetch(e.request);
      if (isApi && fresh.ok) { const c = await caches.open(CACHE); c.put(e.request, fresh.clone()); }
      return fresh;
    } catch {
      const hit = await caches.match(e.request);
      if (hit) return hit;
      if (isApi) return new Response(JSON.stringify({ items: [], offline: true }), { headers: { 'content-type': 'application/json' } });
      throw new Error('offline');
    }
  })());
});
