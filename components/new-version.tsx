"use client"

import * as React from "react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import {
  getServerState,
  getState,
  type Hold,
  hold,
  reloadNow,
  subscribe,
  takeFailedPress,
  watchVersion,
} from "@/lib/new-version"

/** While active, the page does not load itself again for a new build. */
export function useHold(active: boolean, kind: Hold = "work") {
  React.useEffect(() => (active ? hold(kind) : undefined), [active, kind])
}

/** The last press was lost to a new build. A transition around it may then
 * stay pending for good (routerFetch holds the refresh it is tied to), so a
 * dialog must not stay locked on it. */
export function usePressLost() {
  const { stale, failed } = React.useSyncExternalStore(
    subscribe,
    getState,
    getServerState
  )
  return stale && failed
}

// In the root layout, so on every page. A page with nothing at stake loads
// itself again and shows nothing; this bar is for one that has (issue 566).
export function NewVersion({ version }: { version: string }) {
  const [first] = React.useState(version)
  React.useEffect(() => {
    watchVersion(first)
    if (takeFailedPress()) toast.error("剛才沒有完成，請再按一次")
  }, [first])
  const { stale, failed, inCall } = React.useSyncExternalStore(
    subscribe,
    getState,
    getServerState
  )
  // Not a transition: one could stay pending here, see usePressLost.
  const [pending, setPending] = React.useState(false)
  // Nothing at stake: the page is about to go, so the bar would only flash.
  const [late, setLate] = React.useState(false)
  React.useEffect(() => {
    if (!stale) return
    const timer = setTimeout(() => setLate(true), 1500)
    return () => {
      clearTimeout(timer)
      setLate(false)
    }
  }, [stale])
  if (!stale || inCall || !(late || failed)) return null
  return (
    // Over an open dialog too, where a press may just have failed.
    <div
      role="status"
      data-slot="new-version"
      className="fixed top-14 left-1/2 z-60 flex w-max -translate-x-1/2 items-center gap-2 rounded-surface bg-overlay p-2 pl-4 shadow-lg backdrop-blur-md"
    >
      {failed ? "剛才沒有完成，Portal 有新版本" : "Portal 有新版本"}
      <Button
        disabled={pending}
        onClick={async () => {
          setPending(true)
          if (await reloadNow()) return
          setPending(false)
          toast.error("連不上 Portal，等一下再試")
        }}
      >
        重新整理
      </Button>
    </div>
  )
}
