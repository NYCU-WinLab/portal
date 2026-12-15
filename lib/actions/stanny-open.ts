import { eq } from "drizzle-orm"

import type { Actor } from "@/lib/actions/define"
import { db } from "@/lib/db"
import { agents, user } from "@/lib/db/schema"

// Who may talk to the text Stanny in chat yet (issue 596): Loki first, then
// the test accounts, then everyone with an announcement. Its own module so
// chat.ts can ask without importing the Stanny actions, which import chat.

const listed = (name: string) =>
  (process.env[name] ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)

/** STANNY_CHAT_MEMBERS: comma-separated usernames, or "*" for everyone. */
export function chatOpenTo(username: string | null | undefined) {
  const list = listed("STANNY_CHAT_MEMBERS")
  return list.includes("*") || (!!username && list.includes(username))
}

/** Whether this member may find and message Stanny in chat. */
export async function stannyChatOpen(actor: Actor) {
  if (actor.agent || actor.service) return false
  const [row] = await db
    .select({ username: user.username })
    .from(user)
    .where(eq(user.id, actor.userId))
    .limit(1)
  return chatOpenTo(row?.username)
}

let cached: string | null = null

/** The id of the lab's Stanny agent row (handle "stanny", no owner). */
export async function stannyAgentId(): Promise<string | null> {
  if (cached) return cached
  const [row] = await db
    .select({ id: agents.id })
    .from(agents)
    .where(eq(agents.handle, "stanny"))
    .limit(1)
  cached = row?.id ?? null
  return cached
}
