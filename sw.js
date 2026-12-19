const CACHE = "daytona-dashboard-v10";
const SHELL = ["./", "./index.html", "./css/app.css", "./js/refresh.js", "./js/app.js", "./js/render.js", "./js/app-lock.js", "./js/firebase-config.js", "./manifest.webmanifest", "./icons/icon.svg", "./icons/icon-192.png", "./icons/icon-512.png"];
const SHELL_PATHS = new Set(SHELL.map((p) => new URL(p, self.location.href).pathname));
// Public, version-pinned Firebase SDK code is cached too; without it the app
// couldn't even restore the signed-in user offline. This is code only, not
// trip data or a session.
const SDK_URLS = new Set([
  "https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js",
  "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js",
  "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js",
]);

self.addEventListener("install", (e) => {
  e.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(SHELL);
    // SDK caching is best-effort at install; the fetch handler fills any
    // miss on the next online load.
    await Promise.allSettled([...SDK_URLS].map((url) => cache.add(url)));
    await self.skipWaiting();
  })());
});
self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      // Personal and Charlotte share this origin and Cache Storage. Only
      // old Daytona caches belong to this worker.
      .then((keys) => Promise.all(
        keys.filter((k) => k.startsWith("daytona-dashboard-") && k !== CACHE)
          .map((k) => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET") return;

  if (SDK_URLS.has(url.href)) {
    e.respondWith((async () => {
      const cache = await caches.open(CACHE);
      const hit = await cache.match(e.request);
      if (hit) return hit;
      const res = await fetch(e.request);
      if (res.ok) await cache.put(e.request, res.clone());
      return res;
    })());
    return;
  }

  // Only the static app shell is cached from this origin. Firebase/Auth/API
  // traffic and every other request go straight to the network, so private
  // trip data and sessions are never stored in Cache Storage. The trip copy
  // lives in localStorage and app.js controls when it may be shown.
  if (url.origin !== self.location.origin || !SHELL_PATHS.has(url.pathname)) return;
  e.respondWith(
    fetch(e.request).then((res) => {
      if (res.ok) {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copy));
      }
      return res;
    }).catch(() => caches.match(e.request).then((hit) => hit || caches.match("./index.html")))
  );
});
