"use client"

import { useRouter } from "next/navigation"
import { useEffect, useSyncExternalStore } from "react"
import { toast } from "sonner"

import { send } from "@/app/chat/actions"
import { Badge } from "@/components/ui/badge"
import { claim, stopWaiting, unreachable, waiting } from "@/lib/offline"

const watchNetwork = (changed: () => void) => {
  addEventListener("online", changed)
  addEventListener("offline", changed)
  return () => {
    removeEventListener("online", changed)
    removeEventListener("offline", changed)
  }
}

// On every signed-in page: the device's kept chat belongs to this member (a
// previous member's goes), messages written without a network are sent once
// there is one, and losing the network shows.
export function OfflineSync({ userId }: { userId: string }) {
  const router = useRouter()
  const online = useSyncExternalStore(
    watchNetwork,
    () => navigator.onLine,
    () => true
  )
  useEffect(() => {
    const flush = async () => {
      let sent = false
      for (const m of await waiting()) {
        let answer
        try {
          answer = await send({
            channel_id: m.channelId,
            body: m.body,
            client_ref: m.ref,
            ...(m.thread && { thread_root_id: m.thread }),
            ...(m.title && { thread_title: m.title }),
          })
        } catch (error) {
          if (unreachable(error)) return
          throw error
        }
        // Signed out meanwhile: it stays until the member is back.
        if (!answer) return
        await stopWaiting(m.ref)
        sent = true
        // Refused (left the channel): the text is handed back, not lost.
        if (answer.error)
          toast.error(answer.error, {
            description: m.body,
            duration: Infinity,
            action: {
              label: "複製",
              onClick: () => void navigator.clipboard.writeText(m.body),
            },
          })
      }
      if (sent) router.refresh()
    }
    // One tab sends; client_ref makes a repeat harmless anyway.
    const syncOnce = async () => {
      await claim(userId)
      if (!navigator.locks) return flush()
      await navigator.locks.request(
        "portal-waiting",
        { ifAvailable: true },
        async (lock) => {
          if (lock) await flush()
        }
      )
    }
    const sync = () => void syncOnce().catch(() => {})
    if (navigator.onLine) sync()
    addEventListener("online", sync)
    return () => removeEventListener("online", sync)
  }, [userId, router])
  // Under the header, clear of its text and the composer.
  return online ? null : (
    <span className="fixed top-14 left-1/2 z-50 -translate-x-1/2 rounded-control bg-background">
      <Badge role="status" variant="warning">
        離線
      </Badge>
    </span>
  )
}
