"use client"

import * as React from "react"

import { AppBadge } from "@/components/app-badge"
import { AppShell } from "@/components/app-shell"
import { IncomingCall } from "@/components/incoming-call"
import { showBubble } from "@/components/chat-bubble-state"
import { readUnread } from "@/components/unread-action"
import { followAs, liveEvents } from "@/lib/live-events"

type Notice = { count: number; href: string; label: string }

// AppShell with the unread count beside the name, kept live by the chat
// event stream: a message, an edit or a read mark anywhere reads the count
// again (bursts read once). Reading a channel moves its read mark, so the
// count then opens the next channel with unread messages.
export function LiveShell({
  unread,
  session,
  ...props
}: React.ComponentProps<typeof AppShell> & {
  unread: Notice | null
  /** The sign-in's id, null when signed out. */
  session: string | null
}) {
  const [notice, setNotice] = React.useState(unread)
  // A new page render brings a fresh count from the server: take it.
  const [given, setGiven] = React.useState(unread)
  if (given !== unread) {
    setGiven(unread)
    setNotice(unread)
  }
  const signedIn = unread !== null
  // The chat bubble lives in the root layout, so its window stays open from
  // page to page; a page with this shell says it belongs there.
  const count = notice?.count
  React.useEffect(
    () =>
      session && count !== undefined
        ? showBubble({ session, count })
        : undefined,
    [session, count]
  )
  // Calls ringing are read again on every message event (IncomingCall).
  const [pulse, setPulse] = React.useState(0)
  // The streams open a tick after the effects, so this always comes first.
  React.useEffect(() => {
    if (session) followAs(session)
  }, [session])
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
