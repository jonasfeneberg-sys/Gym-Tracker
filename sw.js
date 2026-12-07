// Bump this version whenever you change files, so old caches are cleared.
const CACHE_NAME = "loadr-cache-v7";
const APP_SHELL = [
  "./",
  "./index.html",
  "./loadr.css?v=7",
  "./loadr.js?v=7",
  "./manifest.json",
  "./fonts/caudex-latin-400-normal.woff2",
  "./fonts/caudex-latin-700-normal.woff2",
  "./fonts/caudex-latin-400-italic.woff2",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable-512.png",
  "./icons/apple-touch-icon.png",
  "./icons/favicon-32.png"
];

self.addEventListener("install", event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(key => key !== CACHE_NAME).map(key => caches.delete(key)))
    ).then(() => self.clients.claim())
  );
});

function putInCache(request, response) {
  if (!response || (!response.ok && response.type !== "opaque")) return;
  const copy = response.clone();
  caches.open(CACHE_NAME).then(cache => cache.put(request, copy)).catch(() => {});
}

self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.protocol !== "http:" && url.protocol !== "https:") return;

  // Own files: network first (always get the newest version), cache as offline fallback
  if (url.origin === self.location.origin) {
    event.respondWith(
      fetch(request)
        .then(response => {
          putInCache(request, response);
          return response;
        })
        .catch(() =>
          caches.match(request).then(cached =>
            cached || (request.mode === "navigate" ? caches.match("./index.html") : undefined)
          )
        )
    );
    return;
  }

  // CDN libraries (Chart.js, Tesseract): pinned versions, so cache first
  event.respondWith(
    caches.match(request).then(cached =>
      cached || fetch(request).then(response => {
        putInCache(request, response);
        return response;
      })
    )
  );
});
