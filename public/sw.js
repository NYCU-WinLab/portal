// The portal's service worker (issue 518). It shows pushes and opens what a
// tapped one points at. It caches nothing and has no fetch handler, so every
// page and API answer comes from the network and a deploy never leaves an
// old shell behind. A new version takes over at once.

self.addEventListener("install", () => self.skipWaiting())
self.addEventListener("activate", (event) =>
  event.waitUntil(self.clients.claim())
)

self.addEventListener("push", (event) => {
  let data = {}
  try {
    data = event.data ? event.data.json() : {}
  } catch {}
  const title = data.title || "WinLab"
  const shown = self.registration.showNotification(title, {
    body: data.body || "",
    tag: data.tag,
    renotify: !!data.tag,
    icon: "/icon-192.png",
    data: { url: data.url || "/" },
  })
  const badge =
    typeof data.badge === "number" && "setAppBadge" in navigator
      ? data.badge > 0
        ? navigator.setAppBadge(data.badge)
        : navigator.clearAppBadge()
      : Promise.resolve()
  event.waitUntil(Promise.all([shown, badge.catch(() => {})]))
})

self.addEventListener("notificationclick", (event) => {
  event.notification.close()
  const url = new URL(event.notification.data?.url || "/", self.location.origin)
  if (url.origin !== self.location.origin) return
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({
        type: "window",
        includeUncontrolled: true,
      })
      const open = windows.find(
        (w) => new URL(w.url).origin === self.location.origin
      )
      if (open) {
        await open.focus()
        return open
          .navigate(url.href)
          .catch(() => self.clients.openWindow(url.href))
      }
      return self.clients.openWindow(url.href)
    })()
  )
})
