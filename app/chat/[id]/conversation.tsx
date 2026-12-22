import { MegaphoneIcon } from "lucide-react"
import Link from "next/link"

import { NameLine } from "@/components/name-line"
import { SELF_NOTE } from "@/lib/chat/shown-name"

import type { ShownConversation } from "../conversation"
import { JoinButton } from "../forms"
import { MarkRead } from "../live"
import { Messages } from "./messages"

/** Who a dm is with, or the channel's name. */
export function ConversationTitle({
  shown: { peer, title },
}: {
  shown: ShownConversation
}) {
  return peer ? (
    <NameLine
      name={peer.name}
      original={peer.original}
      owner={peer.agent?.owner}
      note={peer.self ? SELF_NOTE : null}
    />
  ) : (
    title
  )
}

/** Under the messages when there is no composer. */
export const conversationFooter = (shown: ShownConversation) =>
  shown.archived ? (
    <p className="text-muted-foreground">頻道已封存</p>
  ) : shown.canJoin ? (
    <JoinButton channelId={shown.id} />
  ) : undefined

/** A conversation's messages and composer, on its page and in the chat
 * window. What it shows counts as read. */
export function Conversation({ shown }: { shown: ShownConversation }) {
  return (
    <>
      {shown.pinned && (
        <Link
          href={`/chat/${shown.id}?f=announcements`}
          prefetch
          scroll={false}
          className="flex min-h-10 items-center gap-2 rounded-control bg-muted px-3 font-semibold"
        >
          <MegaphoneIcon aria-hidden className="size-4 shrink-0" />
          <span className="min-w-0 truncate">{shown.pinned}</span>
          <span className="ml-auto font-normal text-muted-foreground">
            未讀
          </span>
        </Link>
      )}
      <Messages channelId={shown.id} {...shown.messages} />
      {shown.read && <MarkRead channelId={shown.id} {...shown.read} />}
    </>
  )
}
