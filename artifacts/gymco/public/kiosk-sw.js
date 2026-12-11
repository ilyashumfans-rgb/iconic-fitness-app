// Iconic Fitness attendance kiosk service worker.
// Keeps the kiosk shell (page, scripts, styles, logo) available offline.
// API calls are never cached: scans are queued and signed by the page itself.
const CACHE = "iconic-kiosk-v1";
const SCOPE = new URL(self.registration.scope);
const ROOT = SCOPE.pathname.replace(/kiosk\/?$/, "");

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll([SCOPE.pathname, `${ROOT}logo.svg`])).catch(() => undefined),
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith("iconic-kiosk-") && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith(`${ROOT}api/`)) return;

  if (request.mode === "navigate") {
    // Network first so new releases arrive; cached shell when offline.
    event.respondWith(
      fetch(request)
        .then((response) => {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put(SCOPE.pathname, copy));
          return response;
        })
        .catch(() => caches.match(SCOPE.pathname).then((cached) => cached || Response.error())),
    );
    return;
  }

  // Static assets: serve from cache, refresh in the background.
  event.respondWith(
    caches.open(CACHE).then((cache) =>
      cache.match(request).then((cached) => {
        const network = fetch(request)
          .then((response) => {
            if (response.ok) cache.put(request, response.clone());
            return response;
          })
          .catch(() => cached || Response.error());
        return cached || network;
      }),
    ),
  );
});
