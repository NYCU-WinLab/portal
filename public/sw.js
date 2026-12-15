// The portal's service worker (issue 518). It shows pushes, opens what a
// tapped one points at, and answers a page that cannot be reached with the
// offline page.
//
// What it keeps is the same for everyone: build files (/_next/static, named
// by their content), /offline and /offline/launch, which hold no data. A page, an API answer
// or anything about signing in always comes from the network and is never
// stored, so a deploy leaves no old page behind and a shared device never
// shows someone else's. The member's own chat is kept by lib/offline.ts.

const CACHE = "portal-static-1"
const SHELL = "/offline"
// The outline the installed app opens with, while the real page is on its way.
const LAUNCH = "/offline/launch"
// Put here by a page that runs as the installed app.
const INSTALLED = "/installed"
// A page that takes longer than this is answered with the offline page.
const PATIENCE = 10_000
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
  const launch = await fetch(LAUNCH, {
    cache: "no-cache",
    credentials: "omit",
  })
  if (launch.ok && !launch.redirected) await cache.put(LAUNCH, launch)
  // Files of earlier builds go, oldest first.
  const kept = (await cache.keys()).filter(({ url }) => {
    const path = new URL(url).pathname
    return path.startsWith("/_next/static/") && !files.has(path)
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
  const cache = await caches.open(CACHE)
  const kept = (await cache.match(SHELL)) && (await cache.match(LAUNCH))
  if (kept && Date.now() - shellAt < HOUR) return
  refreshing = true
  try {
    await keepShell()
    shellAt = Date.now()
  } finally {
    refreshing = false
  }
}

/** Whether this is the installed app starting: no window of it is open. */
async function isOpening(event) {
  if (!(await caches.match(INSTALLED, { cacheName: CACHE }))) return false
  const windows = await self.clients.matchAll({
    type: "window",
    includeUncontrolled: true,
  })
  return windows.every((w) => w.id === event.resultingClientId)
}

// While a deploy restarts the portal (some seconds) its gateway answers 502.
// A page opened then waits for it before the offline page (issue 566),
// which would wait for a click: the network itself is up.
const AWAY = [502, 503, 504]
const WAIT_TRIES = 20

const inTime = (page) =>
  Promise.race([
    page,
    new Promise((_, late) =>
      setTimeout(() => late(new Error("too slow")), PATIENCE)
    ),
  ])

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
  const home = url.pathname === "/" && !url.search
  event.respondWith(
    (async () => {
      // The outline asks for this page again as soon as it is on screen.
      if (home && (await isOpening(event))) {
        const launch = await caches.match(LAUNCH, { cacheName: CACHE })
        if (launch) return launch
      }
      const page = (async () =>
        (await event.preloadResponse) ?? (await fetch(request)))()
      // A page nobody waits for any more still fails quietly.
      page.catch(() => {})
      const shell = () => caches.match(SHELL, { cacheName: CACHE })
      try {
        let answer = await inTime(page)
        for (let i = 0; i < WAIT_TRIES && AWAY.includes(answer.status); i++) {
          await new Promise((done) => setTimeout(done, 1000))
          answer = await fetch(request)
        }
        // Still being replaced: the offline page has a retry button.
        if (AWAY.includes(answer.status)) return (await shell()) ?? answer
        event.waitUntil(refreshShell().catch(() => {}))
        return answer
      } catch (error) {
        const kept = await shell()
        if (kept) return kept
        // Nothing kept yet, so a slow page is still better than none.
        return page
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
