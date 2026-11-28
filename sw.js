
const CACHE_NAME = 'opt-morph-v5';

self.addEventListener('install', (event) => {
  // Force the waiting service worker to become the active service worker.
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.filter(key => key !== CACHE_NAME).map(key => caches.delete(key))
      );
    })
  );
  // Take control of all open clients immediately
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  // Skip requests to API, Google, or local IBKR gateway paths
  // The gateway uses /sso, /v1, /static heavily, and they must go to network
  if (
    event.request.url.includes('/ibkr/') || 
    event.request.url.includes('/sso/') || 
    event.request.url.includes('/v1/') || 
    event.request.url.includes('/static/') || 
    event.request.url.includes('google') || 
    event.request.method !== 'GET'
  ) {
    return;
  }

  // Network First, then Cache
  event.respondWith(
    fetch(event.request)
      .then((response) => {
        if (!response || response.status !== 200 || response.type !== 'basic') {
          return response;
        }
        const resClone = response.clone();
        caches.open(CACHE_NAME).then((cache) => {
          cache.put(event.request, resClone);
        });
        return response;
      })
      .catch(() => caches.match(event.request))
  );
});