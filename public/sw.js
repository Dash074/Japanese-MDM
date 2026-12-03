/* Fude service worker: offline practice (NFR-04).
 * - App shell + kanji data are precached on install, together with the build's hashed JS/CSS
 *   (read from index.html), so the app works offline right after the first visit.
 * - Navigations: network-first, falling back to the cached shell (SPA routes work offline).
 *   Only successful responses replace the cached shell; each new shell also caches its assets
 *   and removes assets of older builds, so the cache doesn't grow with every deploy.
 * - Same-origin assets & data: stale-while-revalidate (hashed build assets never change).
 * - Google Fonts: cache-first.
 * - Everything else (e.g. Supabase API) is not touched; the sync layer handles offline itself.
 * Bump VERSION to force clients onto a new cache. */
const VERSION = "fude-v2";
const SHELL = ["/", "/data/kanji.json", "/manifest.webmanifest", "/icon.svg", "/icon-192.png", "/theme-init.js"];

/** Cached files are keyed by URL alone: a `Vary: Origin` (sent by some servers, and the page's
 * crossorigin script/style requests carry an Origin header) must not turn a cached asset into a miss offline. */
const ANY = { ignoreVary: true };

/** Hashed build files referenced by an index.html (e.g. /assets/index-abc123.js). */
const assetsOf = (html) => [...new Set([...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]))];

/** Cache the assets a shell needs and drop cached assets no shell uses any more. */
async function syncAssets(cache, html) {
  const wanted = assetsOf(html);
  await Promise.all(wanted.map((a) => cache.match(a, ANY).then((hit) => hit || cache.add(a)).catch(() => {})));
  const keep = new Set(wanted.map((a) => new URL(a, self.location.origin).href));
  for (const req of await cache.keys())
    if (new URL(req.url).pathname.startsWith("/assets/") && !keep.has(req.url)) await cache.delete(req);
}

self.addEventListener("install", (e) => {
  e.waitUntil(
    caches
      .open(VERSION)
      .then(async (c) => {
        await c.addAll(SHELL);
        const shell = await c.match("/");
        if (shell) await syncAssets(c, await shell.text());
      })
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  if (req.mode === "navigate") {
    e.respondWith(
      fetch(req)
        .then((res) => {
          // Never let an error page (404/500) become the offline shell.
          if (res.ok && res.type === "basic") {
            const copy = res.clone();
            e.waitUntil(
              caches.open(VERSION).then(async (c) => {
                await c.put("/", copy.clone());
                await syncAssets(c, await copy.text());
              }),
            );
          }
          return res;
        })
        .catch(() => caches.match("/", ANY)),
    );
    return;
  }

  if (url.origin === self.location.origin) {
    e.respondWith(
      caches.open(VERSION).then(async (c) => {
        const cached = await c.match(req, ANY);
        const fresh = fetch(req)
          .then((res) => {
            if (res.ok) c.put(req, res.clone());
            return res;
          })
          .catch(() => cached);
        return cached || fresh;
      }),
    );
    return;
  }

  if (url.hostname === "fonts.googleapis.com" || url.hostname === "fonts.gstatic.com") {
    e.respondWith(
      caches.open(VERSION).then(async (c) => {
        const cached = await c.match(req);
        if (cached) return cached;
        const res = await fetch(req);
        if (res.ok || res.type === "opaque") c.put(req, res.clone());
        return res;
      }),
    );
  }
});
