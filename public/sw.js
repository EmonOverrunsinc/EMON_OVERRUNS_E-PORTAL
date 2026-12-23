// Service worker so Windows/Android can install the portal as an app.
// Every page and every record always comes fresh from the server.
// 3.99.574: FASTER OPENING ON PHONES: only the portal's own program files that never change keep a copy on the phone:
// the scripts and the stylesheet with ?v=<fingerprint> (a new version has a new address, so an old copy is never used)
// and the vendor/ libraries (barcodes, PDF, scanner, fonts). The page itself (index.html), version.json, the data and
// the uploaded files are NOT kept: they always come from the server. Anything that fails here simply goes to the network.
const CACHE = "eo-static-1";
const keep = (url) => url.origin === self.location.origin && (url.searchParams.has("v") ? /\.(?:js|css)$/.test(url.pathname) : url.pathname.startsWith("/vendor/"));
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith("eo-static-") && k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  let url; try { url = new URL(req.url); } catch (_) { return; }
  if (!keep(url)) return; // not ours to keep: the browser loads it as always
  e.respondWith((async () => {
    try {
      const cache = await caches.open(CACHE);
      const hit = await cache.match(req);
      // 3.99.630: a library file without ?v= is used from the phone at once, and refreshed in the background for the next
      // opening (so a replaced vendor file reaches every phone)
      if (hit && !url.searchParams.has("v")) e.waitUntil(fetch(req).then((r) => (r.ok && r.type === "basic" ? cache.put(req, r) : null)).catch(() => {}));
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok && res.type === "basic") {
        const copy = res.clone();
        e.waitUntil((async () => {
          // the older copies of the same file (an earlier ?v=) go, so the phone keeps one copy of each file
          if (url.searchParams.has("v")) for (const old of await cache.keys()) { const o = new URL(old.url); if (o.pathname === url.pathname && o.search !== url.search) await cache.delete(old); }
          await cache.put(req, copy);
        })().catch(() => {}));
      }
      return res;
    } catch (_) { return fetch(req); }
  })());
});


// 3.99.335: WEB PUSH: an alert even when the portal is closed (sent by www.emonoverruns.online/api/push); a tap opens the portal
// 3.99.697: ANDROID ALERTS ONLY FROM THE APP: since 3.99.687 an Android phone gets its alerts from the ERP System app, but a
// Chrome alert sign-up saved before stayed until the portal was opened in Chrome again, so the phone kept getting a second
// alert from Chrome that opened Chrome. Now Chrome (or any phone browser) on Android switches its own alerts off at the
// first alert it gets (the app's own browser never gets these alerts: it has no web push). The server then gets
// "gone" for that address and nothing more reaches Chrome.
const onAndroid = /Android/i.test(self.navigator.userAgent || "");
self.addEventListener("push", (e) => {
  e.waitUntil((async () => {
    if (onAndroid) {
      try { const sub = await self.registration.pushManager.getSubscription(); if (sub) await sub.unsubscribe(); } catch (_) {}
      return self.registration.showNotification("EMON OVERRUNS ERP SYSTEM", {
        body: "You have a new notification or message. Open the ERP System app to see it. Alerts now come only from the app.",
        icon: "brand/icon-192.png", badge: "brand/icon-192.png", tag: "eo-push", renotify: true
      });
    }
    return self.registration.showNotification("EMON OVERRUNS ERP SYSTEM", {
      body: "You have a new notification or message. Tap to open.", icon: "brand/icon-192.png", badge: "brand/icon-192.png", tag: "eo-push", renotify: true
    });
  })());
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil((async () => {
    const url = new URL("./#chat", self.registration.scope);
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const portal = windows.find((client) => {
      const open = new URL(client.url);
      return open.origin === url.origin && open.pathname === url.pathname;
    });
    if (!portal) return self.clients.openWindow(url.href);
    await portal.focus();
    portal.postMessage({ type: "open-messages" });
  })());
});
