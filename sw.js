const cacheName = "sb3-shell-3";
self.oninstall = (e) =>
  e.waitUntil(
    caches
      .open(cacheName)
      .then((c) =>
        c.addAll([
          "./",
          "./style.css?v=3",
          "./app.js?v=3",
          "./dwell.mjs",
          "./board.mjs?v=3",
          "./manifest.webmanifest",
          "./icon.svg",
        ]),
      )
      .then(() => self.skipWaiting()),
  );
self.onactivate = (e) => e.waitUntil(self.clients.claim());
self.onfetch = (e) => {
  if (!e.request.url.startsWith(self.registration.scope)) return;
  e.respondWith(
    fetch(e.request).catch(async () =>
      (await caches.open(cacheName)).match(e.request),
    ),
  );
};
