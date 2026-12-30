/// <reference lib="webworker" />
// scripts/build-sw.mjs builds this into dist/sw.js and fills in the two constants below.

// A module, so `self` below can be typed as the service worker's scope.
export {};
declare const self: ServiceWorkerGlobalScope;
declare const __PRECACHE__: string[];
declare const __VERSION__: string;

const PREFIX = "sing-the-word-";
const CACHE = PREFIX + __VERSION__;
/** "/" as the server fills it in (with its address), not the raw index.html. */
const SHELL = "/";
const PAGE_TIMEOUT_MS = 5000;
const precached = new Set(__PRECACHE__);

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll([SHELL, ...__PRECACHE__])));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(names.filter((n) => n.startsWith(PREFIX) && n !== CACHE).map((n) => caches.delete(n)));
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("message", (event) => {
  if (event.data === "skip-waiting") void self.skipWaiting();
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  // The API (sign-in, live updates, recordings, the judge) is never cached.
  if (url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;
  if (request.mode === "navigate") event.respondWith(page(request));
  else if (precached.has(url.pathname)) event.respondWith(fromCache(request));
});

/** Network first, so rooms and sign-in stay current; the saved shell when offline or the server is down. */
async function page(request: Request): Promise<Response> {
  try {
    const res = await withTimeout(fetch(request), PAGE_TIMEOUT_MS);
    // Tailscale answers 502 for a game server that isn't running.
    if (res.status >= 500) throw new Error(`the server answered ${String(res.status)}`);
    if (res.ok && new URL(request.url).pathname === SHELL) {
      const cache = await caches.open(CACHE);
      await cache.put(SHELL, res.clone());
    }
    return res;
  } catch {
    return (await caches.match(SHELL, { cacheName: CACHE })) ?? Response.error();
  }
}

/** Built files have hashed names, so a saved copy is never stale. */
async function fromCache(request: Request): Promise<Response> {
  return (await caches.match(request, { cacheName: CACHE })) ?? fetch(request);
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error("timed out"));
    }, ms);
    p.then(resolve, reject).finally(() => {
      clearTimeout(timer);
    });
  });
}
