"use client"

import { useEffect } from "react"

import { ownsPushDevice } from "@/app/push-actions"

// Registers the portal's service worker (public/sw.js) on every page for a
// signed-in member. A push subscription left on this browser by another
// member, or one removed elsewhere, is dropped here, so a shared device
// never shows someone else's notifications.
export function ServiceWorker() {
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return
    void navigator.serviceWorker
      .register("/sw.js")
      .then(async (reg) => {
        const sub = await reg.pushManager?.getSubscription()
        if (sub && !(await ownsPushDevice(sub.endpoint)))
          await sub.unsubscribe()
      })
      .catch(() => {})
  }, [])
  return null
}
