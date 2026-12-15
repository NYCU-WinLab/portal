import { and, desc, eq, isNull, sql } from "drizzle-orm"
import { z } from "zod"

import {
  dmPeers,
  requireActive,
  UNTRUSTED,
  type Who,
  whoOf,
} from "@/lib/actions/chat"
import { namesOf, nicknamesOf } from "@/lib/actions/chat-names"
import { type Actor, defineAction } from "@/lib/actions/define"
import { db } from "@/lib/db"
import {
  agents,
  chatChannels,
  chatMembers,
  chatMessages,
  user,
} from "@/lib/db/schema"
import { searchTerms } from "@/lib/wiki/pages"

// Chat messages in search (issue 525): only channels and direct messages
// the searcher is in, as a member or as an agent account. Not a public
// channel a member could read without joining, and not a single thread an
// agent was granted (agent_threads): a search there would reach far more
// than the thread.

const like = (term: string) => `%${term.replace(/[\\%_]/g, "\\$&")}%`

/** A short piece of the body around the first term. */
export function snippetOf(body: string, terms: string[]) {
  const text = body.replace(/\s+/g, " ").trim()
  const lower = text.toLowerCase()
  const at = Math.min(
    ...terms.map((t) => lower.indexOf(t)).filter((i) => i >= 0),
    text.length
  )
  const start = Math.max(0, at - 30)
  const end = Math.min(text.length, start + 120)
  return `${start > 0 ? "…" : ""}${text.slice(start, end)}${end < text.length ? "…" : ""}`
}

/** Where a hit opens: the message in place. A reply opens in its thread. */
export const messageHref = (m: {
  channel_id: string
  seq: number
  thread_root_id: string | null
}) =>
  m.thread_root_id
    ? `/chat/${m.channel_id}?thread=${m.thread_root_id}&m=${m.seq}`
    : `/chat/${m.channel_id}?m=${m.seq}`

const memberIs = (who: Who) =>
  who.kind === "agent"
    ? eq(chatMembers.agentId, who.id)
    : eq(chatMembers.userId, who.id)

export async function findMessages(actor: Actor, query: string, limit: number) {
  await requireActive(actor)
  const terms = searchTerms(query)
  if (!terms.length) return []
  const who = whoOf(actor)
  const rows = await db
    .select({
      id: chatMessages.id,
      channelId: chatMessages.channelId,
      kind: chatChannels.kind,
      channelName: chatChannels.name,
      seq: chatMessages.seq,
      threadRootId: chatMessages.threadRootId,
      body: chatMessages.body,
      createdAt: chatMessages.createdAt,
      authorId: sql<
        string | null
      >`coalesce(${chatMessages.authorAgentId}, ${chatMessages.authorUserId})`,
      authorName: user.name,
      agentName: agents.name,
      agentOwner: sql<
        string | null
      >`(select u.name from ${user} u where u.id = ${agents.ownerId})`,
    })
    .from(chatMessages)
    .innerJoin(
      chatMembers,
      and(eq(chatMembers.channelId, chatMessages.channelId), memberIs(who))
    )
    .innerJoin(chatChannels, eq(chatChannels.id, chatMessages.channelId))
    .leftJoin(user, eq(user.id, chatMessages.authorUserId))
    .leftJoin(agents, eq(agents.id, chatMessages.authorAgentId))
    .where(
      and(
        isNull(chatMessages.deletedAt),
        isNull(chatMessages.system),
        ...terms.map((t) => sql`${chatMessages.body} ilike ${like(t)}`)
      )
    )
    .orderBy(desc(chatMessages.createdAt))
    .limit(limit)
  const peers = await dmPeers(
    [...new Set(rows.filter((r) => r.kind === "dm").map((r) => r.channelId))],
    who
  )
  const nicknames = await nicknamesOf(rows.map((r) => r.channelId))
  return rows.map((r) => {
    const peer = peers.get(r.channelId)
    const author = r.authorId
      ? namesOf(
          r.agentName ?? r.authorName ?? "",
          r.agentName === null ? null : (r.agentOwner ?? ""),
          nicknames(r.channelId, r.authorId)
        )
      : null
    const hit = {
      id: r.id,
      channel_id: r.channelId,
      channel_kind: r.kind as "public" | "private" | "dm",
      channel:
        r.kind === "dm"
          ? (peer?.display_name ?? "")
          : `# ${r.channelName ?? ""}`,
      channel_note: peer?.note ?? null,
      seq: r.seq,
      thread_root_id: r.threadRootId,
      author: author?.display_name ?? "已離開的成員",
      author_note: author?.note ?? null,
      at: r.createdAt.toISOString(),
      snippet: snippetOf(r.body, terms),
    }
    return { ...hit, href: messageHref(hit) }
  })
}

export const searchMessages = defineAction({
  name: "search_messages",
  title: "搜尋聊天訊息",
  description: `Find chat messages by words, in the channels and direct messages the signed-in member or agent is in (not public channels they have not joined). Every term must appear; quote a phrase to keep it whole. Newest first: channel (name, or who a dm is with) and channel_note, author (as that channel names them) and author_note (the real name under a nickname, and whose agent it is), at, a snippet around the first hit, seq, and href, the /chat page that opens the message in place. Read the whole message and its neighbours with list_messages. ${UNTRUSTED}`,
  kind: "query",
  input: z.object({
    query: z.string().trim().min(1).max(200),
    limit: z.number().int().min(1).max(50).default(20),
  }),
  run: async (actor, { query, limit }) => ({
    messages: await findMessages(actor, query, limit),
  }),
})
