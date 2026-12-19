/// <reference lib="webworker" />
// The service worker: makes the game open fast, install as an app, and keeps
// the one-phone game working without a connection. scripts/build-sw.mjs
// compiles it into dist/sw.js and fills in the file list and version.

// A module, so `self` below can be typed as the service worker's scope.
export {};
declare const self: ServiceWorkerGlobalScope;
/** Every built file (scripts, styles, fonts, icons), filled in at build time. */
declare const __PRECACHE__: string[];
/** A hash of the build, so each release gets its own cache. */
declare const __VERSION__: string;

const PREFIX = "sing-the-word-";
const CACHE = PREFIX + __VERSION__;
/** The app shell: the page every address uses, as the server fills it in. */
const SHELL = "/";
/** How long to wait for the server before opening the saved copy instead. */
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

// The page asks for this when the player taps "Update now".
self.addEventListener("message", (event) => {
  if (event.data === "skip-waiting") void self.skipWaiting();
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  // The API (sign-in, live room updates, recordings, the judge) always goes
  // straight to the server, never through a cache.
  if (url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;
  if (request.mode === "navigate") event.respondWith(page(request));
  else if (precached.has(url.pathname)) event.respondWith(fromCache(request));
});

/** Pages: the server first, so rooms and sign-in are current; the saved shell when offline. */
async function page(request: Request): Promise<Response> {
  try {
    const res = await withTimeout(fetch(request), PAGE_TIMEOUT_MS);
    if (res.ok && new URL(request.url).pathname === SHELL) {
      const cache = await caches.open(CACHE);
      await cache.put(SHELL, res.clone());
    }
    return res;
  } catch {
    return (await caches.match(SHELL, { cacheName: CACHE })) ?? Response.error();
  }
}

/** Built files never change under the same name, so the saved copy is always right. */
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
