/* Ayat & Science (Sci-QH) service worker v0.8.2:
   - Manifests: network-first with 2.5s timeout race so subway/lie-fi never hangs.
   - Versioned packs & shards: cache-first for instant offline performance.
   - Rejects HTML-instead-of-JSON (looksLikeHtml) before cache.put().
   - Quran text is never cached here — it lives in IndexedDB via Content Sync. */
const SHELL_CACHE = "sci-qh-shell-v2-0.8.2";
const RUNTIME_CACHE = "sci-qh-runtime-v2-0.8.2";
const SHELL = ["/", "/index.html", "/manifest.webmanifest", "/icon.svg"];

function looksLikeHtmlStart(text) {
  const s = (text || "").trimStart().slice(0, 64).toLowerCase();
  return s.startsWith("<!doctype") || s.startsWith("<html") || s.startsWith("<head") || s.startsWith("<body");
}

async function safeCachePut(cacheName, req, res) {
  if (!res || !res.ok) return res;
  const ct = (res.headers.get("content-type") || "").toLowerCase();
  if (ct.includes("text/html")) return res;
  try {
    const clone = res.clone();
    const head = await clone.text();
    if (looksLikeHtmlStart(head)) return res;
    const cache = await caches.open(cacheName);
    await cache.put(req, res.clone());
  } catch {
    /* ignore quota or clone errors */
  }
  return res;
}

async function fetchWithTimeout(req, ms) {
  const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), ms) : null;
  try {
    return await fetch(req, ctrl ? { signal: ctrl.signal } : undefined);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((k) => k !== SHELL_CACHE && k !== RUNTIME_CACHE).map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return;

  // Manifests: network-first with 2.5s timeout -> cached fallback
  if (url.pathname.endsWith("manifest.json") || url.pathname.endsWith("latest.json")) {
    event.respondWith(
      fetchWithTimeout(req, 2500)
        .then((res) => safeCachePut(RUNTIME_CACHE, req, res))
        .catch(() => caches.match(req)),
    );
    return;
  }

  // Versioned/static packs, data, locales: cache-first -> network + HTML guard
  if (
    url.pathname.startsWith("/packs/") ||
    url.pathname.startsWith("/data/") ||
    url.pathname.startsWith("/locales/")
  ) {
    event.respondWith(
      caches.match(req).then((cached) => {
        if (cached) return cached;
        return fetch(req).then((res) => safeCachePut(RUNTIME_CACHE, req, res));
      }),
    );
    return;
  }

  // App shell: stale-while-revalidate
  event.respondWith(
    caches.match(req).then((cached) => {
      const net = fetch(req)
        .then((res) => {
          if (res && res.ok) {
            caches.open(SHELL_CACHE).then((c) => c.put(req, res.clone())).catch(() => {});
          }
          return res;
        })
        .catch(() => cached);
      return cached || net;
    }),
  );
});
