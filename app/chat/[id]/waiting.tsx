"use client"

import * as React from "react"

import { Message } from "@/components/message-list"
import { type Waiting, WAITING_CHANGED, waiting } from "@/lib/offline"

import { Body } from "./text"

/** The member's messages that have not left this device yet, under the
 * list they belong to. */
export function WaitingMessages({
  channelId,
  thread,
}: {
  channelId: string
  thread?: string
}) {
  const [items, setItems] = React.useState<Waiting[]>([])
  React.useEffect(() => {
    let live = true
    const read = () =>
      void waiting()
        .then((all) => live && setItems(all))
        .catch(() => {})
    read()
    addEventListener(WAITING_CHANGED, read)
    return () => {
      live = false
      removeEventListener(WAITING_CHANGED, read)
    }
  }, [])
  return items
    .filter((m) => m.channelId === channelId && m.thread === thread)
    .map((m) => (
      <Message
        key={m.ref}
        author={{ name: "我" }}
        time="等待送出"
        dateTime={m.at}
        title={m.title}
        className="text-muted-foreground"
      >
        <Body text={m.body} />
      </Message>
    ))
}
