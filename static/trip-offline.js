const cacheName = "roambyday-offline-v1";
const editorShell = "/trips/offline/edit";
const appShell = [
    "/", editorShell, "/trips/shared", "/static/style.css", "/static/script.js",
    "/static/trips.js", "/static/trip_links.js", "/static/trip_extras.js", "/static/shared_trip.js",
    "/static/roambyday.svg", "/static/fuji.jpg", "/static/amalfi.jpg", "/static/cappadocia.jpg",
    "/static/switzerland.jpg", "/static/santorini.jpg", "/static/lapland.jpg"
];
const staticPaths = new Set(appShell.filter((path) => path.startsWith("/static/")));

self.addEventListener("install", (event) => {
    const requests = appShell.map((path) => new Request(new URL(path, self.location.origin), { cache: "reload" }));
    event.waitUntil(caches.open(cacheName).then((cache) => cache.addAll(requests)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (event) => {
    event.waitUntil(caches.keys().then((keys) => Promise.all(keys
        .filter((key) => key !== cacheName &&
            (key.startsWith("roambyday-offline-") || key.startsWith("tripmate-offline-")))
        .map((key) => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (event) => {
    const request = event.request;
    const url = new URL(request.url);
    if (request.method !== "GET" || url.origin !== self.location.origin) return;
    const navigation = request.mode === "navigate";
    const fallback = /^\/trips\/[^/]+\/edit$/.test(url.pathname) ? editorShell : url.pathname;
    if (navigation ? !appShell.includes(fallback) : !staticPaths.has(url.pathname)) return;
    event.respondWith((async () => {
        const cache = await caches.open(cacheName);
        try {
            const response = await fetch(request);
            if (!navigation && response.ok) {
                try {
                    await cache.put(url.pathname, response.clone());
                } catch {
                    // The network response is still usable if the cache is full.
                }
            }
            return response;
        } catch {
            return await cache.match(fallback) || Response.error();
        }
    })());
});
