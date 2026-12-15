import * as React from "react"

// The search shortcut as this device's keyboard names it: ⌘K on Apple, Ctrl K
// elsewhere, nothing on a phone. The key handler takes either on any system.
function searchKeys() {
  const ua = navigator.userAgent
  if (/iPhone|iPod|Android/.test(ua)) return ""
  const platform =
    (navigator as { userAgentData?: { platform?: string } }).userAgentData
      ?.platform || navigator.platform
  return /mac|ipad/i.test(platform) ? "⌘K" : "Ctrl K"
}

const never = () => () => {}

/** Null on the server and until the page knows its device, so a Mac never
 * sees Ctrl first. */
export const useSearchKeys = () =>
  React.useSyncExternalStore<string | null>(never, searchKeys, () => null)
