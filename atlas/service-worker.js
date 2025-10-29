const STATIC_CACHE = 'atlas_tracker-static-v1';
const RUNTIME_CACHE = 'atlas_tracker-runtime-v1';
const STATIC_FILES = [
  '/', '/index.html', '/style.css', '/script.js', '/manifest.json'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(STATIC_CACHE).then(cache => cache.addAll(STATIC_FILES))
  );
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys => Promise.all(
      keys.filter(k => k !== STATIC_CACHE && k !== RUNTIME_CACHE).map(k => caches.delete(k))
    ))
  );
  self.clients.claim();
});

self.addEventListener('fetch', event => {
  const req = event.request;
  const url = new URL(req.url);

  // Network-first for Launch Library API so we get fresh launches (fallback to cache)
  if(url.hostname.includes('thespacedevs.com')){
    event.respondWith(
      fetch(req).then(res => {
        const copy = res.clone();
        caches.open(RUNTIME_CACHE).then(cache => cache.put(req, copy));
        return res;
      }).catch(() => caches.match(req))
    );
    return;
  }

  // Cache-first for static assets
  event.respondWith(
    caches.match(req).then(cached => cached || fetch(req).then(net => {
      // optionally cache new requests
      return caches.open(RUNTIME_CACHE).then(cache => { cache.put(req, net.clone()); return net; });
    })).catch(() => caches.match('/index.html'))
  );
});
