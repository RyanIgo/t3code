// Fleet fork (#55): phone alerts for Rigo's Needs you list. The hub's push carries no data; this
// asks the hub what needs him now and shows one notification (replacing the last). It handles
// only push and notification clicks: it never touches the app's requests.

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  event.waitUntil(
    fetch("/fleet/needs", { credentials: "include" })
      .then((response) => (response.ok ? response.json() : { needs: [] }))
      .catch(() => ({ needs: [] }))
      .then((data) => {
        const checkIn = data.checkIn;
        const alert = checkIn?.lastAlert;
        const recent = alert && Date.now() - Date.parse(alert.at) < 10 * 60_000;
        // a milestone that finished ahead of its check-in, told at once, in its own notice.
        const early = recent && Array.isArray(alert.early) ? alert.early : [];
        const earlyShown = Promise.all(
          early.map((finish) =>
            self.registration.showNotification(
              `T3 · ${finish.milestone ?? `#${finish.item.number}`} finished early`,
              {
                body: `#${finish.item.number} ${finish.item.title}\nCharter #${finish.charter.number} · ready before the ${finish.checkIn.time} check-in`,
                tag: `fleet-early-${finish.id}`,
                icon: "/icon-192x192.png",
                badge: "/favicon-32x32.png",
                data: { url: "/hub/overview" },
              },
            ),
          ),
        );
        if (alert?.earlyOnly) return earlyShown;
        return Promise.all([earlyShown, showNeeds(data, checkIn, alert, recent)]);
      }),
  );
});

/** The check-in notice, or what needs him now. */
function showNeeds(data, checkIn, alert, recent) {
  // a check-in alert is one notification for everything that waited for it.
  if (alert?.kind === "checkin" && recent)
    return self.registration.showNotification(`T3 · ${alert.time} check-in`, {
      body: `${checkIn.checkin} for you, about ${checkIn.minutes} min: ${checkIn.summary}${checkIn.carriedOver ? ` (${checkIn.carriedOver} carried over)` : ""}`,
      tag: "fleet-checkin",
      renotify: true,
      icon: "/icon-192x192.png",
      badge: "/favicon-32x32.png",
      data: { url: "/hub/overview" },
    });
  const all = Array.isArray(data.needs) ? data.needs : [];
  // With check-ins, only what stopped work alerts between them.
  const needs = checkIn ? all.filter((need) => need.when === "now") : all;
  const newest = needs.toSorted((a, b) => String(b.at).localeCompare(String(a.at)))[0];
  const title = needs.length > 1 ? `${needs.length} things need you` : "Something needs you";
  // Who is asking first (repo › agent › Work Item), then the ask itself.
  const source = newest
    ? [
        newest.app,
        newest.agent || (newest.chat && newest.chat !== newest.app ? newest.chat : null),
        newest.item ? `#${newest.item.number} ${newest.item.title}` : null,
      ]
        .filter(Boolean)
        .join(" › ")
    : "";
  const body = newest ? `${source ? `${source}\n` : ""}${newest.text}` : "Open Home to see it.";
  return self.registration.showNotification(title, {
    body,
    tag: "fleet-needs",
    renotify: true,
    icon: "/icon-192x192.png",
    badge: "/favicon-32x32.png",
    data: { url: "/hub/overview" },
  });
}

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = event.notification.data?.url ?? "/hub/overview";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
      const open = windows.find((client) => new URL(client.url).pathname.startsWith("/hub"));
      if (open) return open.focus().then((client) => client.navigate?.(url));
      return self.clients.openWindow(url);
    }),
  );
});
