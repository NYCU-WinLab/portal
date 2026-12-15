"use client"

import { useEffect } from "react"

// The installed app's icon shows the header's unread count (issue 518),
// which LiveShell keeps live from the chat stream. Browsers without the
// Badging API (Android, iOS outside the home screen) ignore it.
export function AppBadge({ count }: { count: number }) {
  useEffect(() => {
    if (!("setAppBadge" in navigator)) return
    const done =
      count > 0 ? navigator.setAppBadge(count) : navigator.clearAppBadge()
    done.catch(() => {})
  }, [count])
  return null
}
