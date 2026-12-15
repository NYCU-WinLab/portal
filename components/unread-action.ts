"use server"

import { getUnread } from "@/lib/actions/chat"
import { runAction } from "@/lib/actions/define"
import { getSession } from "@/lib/auth/session"

/** The header's unread count and where it opens: the channel with the
 * oldest unread message (the page opens at its "new messages" line). Null
 * signed out or when the read fails. */
export async function readUnread() {
  const session = await getSession()
  if (!session) return null
  const unread = await runAction(
    getUnread,
    { userId: session.user.id, via: "web" },
    {}
  ).catch(() => null)
  if (!unread) return null
  return {
    count: unread.count,
    href: unread.first ? `/chat/${unread.first.channel_id}` : "/chat",
    label: "則未讀訊息",
  }
}
