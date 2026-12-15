"use client"

import { useEffect } from "react"

import { ownsPushDevice } from "@/app/push-actions"
import { installedApp } from "@/lib/installed-app"
import { pushSubscription } from "@/lib/push-subscription"

const CHECKED = "portal:push-checked"

// Registers the portal's service worker (public/sw.js) for a signed-in
// member. A push subscription left on this browser by another member, or one
// removed elsewhere, is dropped here, so a shared device never shows someone
// else's notifications. That check runs once per launch and member.
export function ServiceWorker({ userId }: { userId: string }) {
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return
    void (async () => {
      await navigator.serviceWorker.register("/sw.js")
      // Tells the worker this is the installed app, which opens with an
      // outline of the page (public/sw.js, /offline/launch).
      if (installedApp())
        await (
          await caches.open("portal-static-1")
        ).put("/installed", new Response(""))
      if (sessionStorage.getItem(CHECKED) === userId) return
      sessionStorage.setItem(CHECKED, userId)
      const sub = await pushSubscription()
      if (sub && !(await ownsPushDevice(sub.endpoint))) await sub.unsubscribe()
    })().catch(() => {})
  }, [userId])
  return null
}
