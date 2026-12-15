/* Ayat & Science service worker: offline-first app shell + runtime cache.
   Quran text is never cached here — it lives in IndexedDB via Content Sync.
   v0.5.6: bumped cache names to purge stale v1 iOS/browser caches, and switched
   /packs/* and /data/* to network-first (rejecting HTML-instead-of-JSON). */
const SHELL_CACHE = "sci-qh-shell-v2-0.5.6";
const RUNTIME_CACHE = "sci-qh-runtime-v2-0.5.6";
const SHELL = ["/", "/index.html", "/manifest.webmanifest", "/icon.svg"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => k !== SHELL_CACHE && k !== RUNTIME_CACHE).map((k) => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET") return;
  // API (Quran Content Sync proxy) is network-only; verses cache in IndexedDB.
  if (url.pathname.startsWith("/api/")) return;

  // Navigations: network first, fall back to the cached shell offline.
  if (event.request.mode === "navigate") {
    event.respondWith(
      fetch(event.request)
        .then((res) => {
          const copy = res.clone();
          caches.open(SHELL_CACHE).then((cache) => cache.put("/index.html", copy));
          return res;
        })
        .catch(() => caches.match("/index.html"))
    );
    return;
  }

  // Corpus packs & neural shards: network-first so fresh manifests/packs win after deploy,
  // never caching HTML fallback pages as JSON, with offline cache fallback.
  if (url.origin === self.location.origin && (url.pathname.startsWith("/packs/") || url.pathname.startsWith("/data/"))) {
    event.respondWith(
      fetch(event.request)
        .then((res) => {
          const ct = (res.headers.get("content-type") || "").toLowerCase();
          if (res.ok && !ct.includes("text/html")) {
            const copy = res.clone();
            caches.open(RUNTIME_CACHE).then((cache) => cache.put(event.request, copy));
          }
          return res;
        })
        .catch(() => caches.match(event.request))
    );
    return;
  }

  // Same-origin hashed JS/CSS assets: cache first, then network + store.
  if (url.origin === self.location.origin) {
    event.respondWith(
      caches.match(event.request).then((cached) => {
        if (cached) return cached;
        return fetch(event.request).then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(RUNTIME_CACHE).then((cache) => cache.put(event.request, copy));
          }
          return res;
        });
      })
    );
    return;
  }

  // Cross-origin (Google Fonts progressive enhancement): stale-while-revalidate.
  event.respondWith(
    caches.open(RUNTIME_CACHE).then(async (cache) => {
      const cached = await cache.match(event.request);
      const network = fetch(event.request)
        .then((res) => { if (res.ok || res.type === "opaque") cache.put(event.request, res.clone()); return res; })
        .catch(() => cached);
      return cached || network;
    })
  );
});

// Anchor notifications deep-link to their card.
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || "#/";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ("focus" in client) {
          client.navigate("/" + url).catch(() => undefined);
          return client.focus();
        }
      }
      return self.clients.openWindow("/" + url);
    })
  );
});
