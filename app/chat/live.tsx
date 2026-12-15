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
    let done = false
    // A failed request (offline, or a deploy moved the action) must not be an
    // unhandled rejection: wait for the network or the tab, then try again.
    const read = () => {
      if (done || document.visibilityState !== "visible") return
      markRead(channelId, seq, threadRootId).then(
        () => {
          done = true
          stop()
        },
        () => {}
      )
    }
    const stop = () => {
      document.removeEventListener("visibilitychange", read)
      window.removeEventListener("online", read)
    }
    document.addEventListener("visibilitychange", read)
    window.addEventListener("online", read)
    read()
    return () => {
      done = true
      stop()
    }
  }, [channelId, seq, threadRootId])
  return null
}
