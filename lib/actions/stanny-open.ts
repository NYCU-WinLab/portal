import { and, eq } from "drizzle-orm"

import type { Actor } from "@/lib/actions/define"
import { db } from "@/lib/db"
import { agents, stannySessions, user } from "@/lib/db/schema"

// Who may talk to the text Stanny in chat (issue 596): STANNY_CHAT_MEMBERS,
// first test accounts and Loki, then everyone ("*"). Its own module so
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

/** STANNY_CHANNEL_MEMBERS: who may @mention Stanny in a channel and get
 * an answer (issue 711); the same form, off until set. */
export function channelOpenTo(username: string | null | undefined) {
  const list = listed("STANNY_CHANNEL_MEMBERS")
  return list.includes("*") || (!!username && list.includes(username))
}

/** Where a Stanny session talks (voice, dm or channel); null for anyone
 * else. Here so an action can narrow itself without importing Stanny's. */
export async function stannySurface(actor: Actor) {
  if (actor.agent !== "stanny" || !actor.tokenId) return null
  const [row] = await db
    .select({ surface: stannySessions.surface })
    .from(stannySessions)
    .where(
      and(
        eq(stannySessions.id, actor.tokenId),
        eq(stannySessions.userId, actor.userId)
      )
    )
    .limit(1)
  return row?.surface ?? null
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
