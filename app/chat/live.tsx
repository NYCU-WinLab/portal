"use client"

import { useRouter } from "next/navigation"
import * as React from "react"

import { afterLoad } from "@/components/after-load"

import { markRead } from "./actions"

// Chat follows its own events (/api/inbox/stream?chat=1), not the lab-wide
// change stream. A message refreshes the pages showing that channel at once,
// and the others a moment later, for the numbers in the list beside them: they
// have to agree with the header's. Bursts refresh once.
export function ChatLive({ channelId }: { channelId?: string }) {
  const router = useRouter()
  React.useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    let due = 0
    const refresh = (delay = 150) => {
      const at = Date.now() + delay
      // A refresh already coming sooner covers this one.
      if (timer && due <= at) return
      clearTimeout(timer)
      due = at
      timer = setTimeout(() => {
        timer = undefined
        router.refresh()
      }, delay)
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
          else if (event.type !== "chat.reaction.updated") refresh(1000)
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
      // The stream opens after the load event, so events from before it (the
      // read mark this page just set, a message) were missed. Catch up once
      // when it opens, and again after sleep or a dropped network.
      source.onopen = () => refresh()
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
