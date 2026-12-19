// Service worker for push alerts only: no caching and no fetch handler, so pages load exactly as
// they do without it. Registered by src/scripts/alerts.js when a reader turns alerts on.
const ORIGIN = self.location.origin;

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: event.data?.text() };
  }
  event.waitUntil(
    self.registration.showNotification(data.title || "Friday & Saturday Wire", {
      body: data.body || "",
      tag: data.tag,
      icon: "/icons/icon-192.png",
      badge: "/icons/badge-96.png",
      data: { url: data.url || "/" },
    }),
  );
});

/** Only this site's own pages: a notification can never open somewhere else. */
const target = (url) => {
  try {
    const u = new URL(url, ORIGIN);
    return u.origin === ORIGIN ? u.href : `${ORIGIN}/`;
  } catch {
    return `${ORIGIN}/`;
  }
};

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = target(event.notification.data?.url);
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const client of windows) {
        if (!client.url.startsWith(ORIGIN)) continue;
        try {
          await client.focus();
          if (client.url !== url) await client.navigate(url);
          return;
        } catch {
          // Pages opened before this worker took control can't be navigated: open a new one.
        }
      }
      await self.clients.openWindow(url);
    })(),
  );
});

// The browser replaced the subscription (keys rotated or expired): store the new one.
self.addEventListener("pushsubscriptionchange", (event) => {
  event.waitUntil(
    (async () => {
      const subscription =
        event.newSubscription ||
        (event.oldSubscription && (await self.registration.pushManager.subscribe(event.oldSubscription.options)));
      if (!subscription) return;
      await fetch("/api/push/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subscription, replaces: event.oldSubscription?.endpoint }),
      });
    })(),
  );
});
