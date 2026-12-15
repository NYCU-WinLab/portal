"use client"

import * as React from "react"

import { AppBadge } from "@/components/app-badge"
import { AppShell } from "@/components/app-shell"
import { IncomingCall } from "@/components/incoming-call"
import { readUnread } from "@/components/unread-action"
import { liveEvents } from "@/lib/live-events"

type Notice = { count: number; href: string; label: string }

// AppShell with the unread count beside the name, kept live by the chat
// event stream: a message, an edit or a read mark anywhere reads the count
// again (bursts read once). Reading a channel moves its read mark, so the
// count then opens the next channel with unread messages.
export function LiveShell({
  unread,
  ...props
}: React.ComponentProps<typeof AppShell> & { unread: Notice | null }) {
  const [notice, setNotice] = React.useState(unread)
  // A new page render brings a fresh count from the server: take it.
  const [given, setGiven] = React.useState(unread)
  if (given !== unread) {
    setGiven(unread)
    setNotice(unread)
  }
  const signedIn = unread !== null
  // Calls ringing are read again on every message event (IncomingCall).
  const [pulse, setPulse] = React.useState(0)
  React.useEffect(() => {
    if (!signedIn) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const read = () => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        void readUnread().then((next) => next && setNotice(next))
      }, 300)
    }
    const ring = () => setPulse((n) => n + 1)
    const stop = liveEvents(
      "/api/inbox/stream?chat=1",
      [
        "chat.message.created",
        "chat.message.updated",
        "chat.channel.updated",
        "chat.read",
      ],
      ({ type }) => {
        read()
        if (type.startsWith("chat.message.")) ring()
      },
      () => {
        read()
        ring()
      }
    )
    return () => {
      clearTimeout(timer)
      stop()
    }
  }, [signedIn])
  return (
    <>
      {/* The installed app's icon shows the same number (issue 518). */}
      {notice && <AppBadge count={notice.count} />}
      <IncomingCall signedIn={signedIn} pulse={pulse} />
      <AppShell {...props} notice={notice ?? undefined} />
    </>
  )
}
