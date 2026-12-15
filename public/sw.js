// The portal's service worker (issue 518). It shows pushes, opens what a
// tapped one points at, and answers a page that cannot be reached with the
// offline page.
//
// What it keeps is the same for everyone: build files (/_next/static, named
// by their content) and /offline, which holds no data. A page, an API answer
// or anything about signing in always comes from the network and is never
// stored, so a deploy leaves no old page behind and a shared device never
// shows someone else's. The member's own chat is kept by lib/offline.ts.

const CACHE = "portal-static-1"
const SHELL = "/offline"
const MAX_FILES = 400
const HOUR = 60 * 60 * 1000

/** Stores the offline page with the build files it names, so it opens
 * complete. Nothing is stored unless all of them arrived. */
async function keepShell() {
  const page = await fetch(SHELL, { cache: "no-cache", credentials: "omit" })
  if (!page.ok || page.redirected) return
  const html = await page.clone().text()
  const files = new Set(html.match(/\/_next\/static\/[^"'\\\s)]+/g) ?? [])
  const cache = await caches.open(CACHE)
  await Promise.all(
    [...files].map(async (file) => {
      if (!(await cache.match(file))) await cache.add(file)
    })
  )
  await cache.put(SHELL, page)
  // Files of earlier builds go, oldest first.
  const kept = (await cache.keys()).filter(({ url }) => {
    const path = new URL(url).pathname
    return path !== SHELL && !files.has(path)
  })
  await Promise.all(
    kept
      .slice(0, Math.max(0, kept.length - MAX_FILES))
      .map((old) => cache.delete(old))
  )
}

self.addEventListener("install", (event) => {
  self.skipWaiting()
  // Without it the worker still shows pushes.
  event.waitUntil(keepShell().catch(() => {}))
})
self.addEventListener("activate", (event) =>
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys())
        if (name.startsWith("portal-") && name !== CACHE)
          await caches.delete(name)
      await self.registration.navigationPreload?.enable()
      await self.clients.claim()
    })()
  )
)

// A deploy changes the offline page without changing this file, and a try
// that failed (the server was restarting) is made again on the next page.
let shellAt = Date.now()
let refreshing = false
async function refreshShell() {
  if (refreshing) return
  const kept = await caches.match(SHELL, { cacheName: CACHE })
  if (kept && Date.now() - shellAt < HOUR) return
  refreshing = true
  try {
    await keepShell()
    shellAt = Date.now()
  } finally {
    refreshing = false
  }
}

// Signing in and what is not a page: the browser handles them alone.
const ALONE = /^\/(?:api|oauth|mcp|sign-in|consent|\.well-known)(?:\/|$)/

self.addEventListener("fetch", (event) => {
  const { request } = event
  const url = new URL(request.url)
  if (request.method !== "GET" || url.origin !== self.location.origin) return

  if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE)
        const hit = await cache.match(request)
        if (hit) return hit
        const answer = await fetch(request)
        if (answer.status === 200)
          event.waitUntil(cache.put(request, answer.clone()).catch(() => {}))
        return answer
      })()
    )
    return
  }

  if (request.mode !== "navigate" || ALONE.test(url.pathname)) return
  event.respondWith(
    (async () => {
      try {
        const answer = (await event.preloadResponse) ?? (await fetch(request))
        event.waitUntil(refreshShell().catch(() => {}))
        return answer
      } catch (error) {
        const shell = await caches.match(SHELL, { cacheName: CACHE })
        if (shell) return shell
        throw error
      }
    })()
  )
})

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
