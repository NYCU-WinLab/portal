"use client"

import { useRouter } from "next/navigation"
import * as React from "react"

import { afterLoad } from "@/components/after-load"

import { markRead } from "./actions"

// Chat follows its own events (/api/inbox/stream?chat=1), not the lab-wide
// change stream: a message refreshes only the pages showing that channel,
// or the channel list. Bursts refresh once.
export function ChatLive({ channelId }: { channelId?: string }) {
  const router = useRouter()
  React.useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    let opened = false
    const refresh = () => {
      clearTimeout(timer)
      timer = setTimeout(() => router.refresh(), 150)
    }
    const stop = afterLoad(() => {
      const source = new EventSource("/api/inbox/stream?chat=1")
      const onEvent = (event: MessageEvent) => {
        try {
          const data = JSON.parse(String(event.data)) as {
            chat?: { channel_id: string }
          }
          // A channel's own change (its name, a call in it) also shows in the
          // list beside whatever channel is open.
          if (
            !channelId ||
            data.chat?.channel_id === channelId ||
            event.type === "chat.channel.updated"
          )
            refresh()
        } catch {}
      }
      for (const type of [
        "chat.message.created",
        "chat.message.updated",
        "chat.reaction.updated",
        "chat.channel.updated",
        "chat.read",
      ])
        source.addEventListener(type, onEvent)
      // Back after sleep or a dropped network: catch up once.
      source.onopen = () => {
        if (opened) refresh()
        opened = true
      }
      return () => source.close()
    })
    return () => {
      clearTimeout(timer)
      stop()
    }
  }, [router, channelId])
  return null
}

/** Moves the member's read mark to what the page shows, once it is
 * visible. */
export function MarkRead({
  channelId,
  seq,
  threadRootId,
}: {
  channelId: string
  seq: number
  threadRootId?: string
}) {
  React.useEffect(() => {
    if (!seq) return
    const read = () => {
      if (document.visibilityState !== "visible") return false
      void markRead(channelId, seq, threadRootId)
      return true
    }
    if (read()) return
    const onVisible = () => {
      if (read()) document.removeEventListener("visibilitychange", onVisible)
    }
    document.addEventListener("visibilitychange", onVisible)
    return () => document.removeEventListener("visibilitychange", onVisible)
  }, [channelId, seq, threadRootId])
  return null
}
