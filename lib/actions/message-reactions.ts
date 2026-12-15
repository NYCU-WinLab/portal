import { asc, eq, inArray, sql } from "drizzle-orm"

import { namesOf, nicknamesOf } from "@/lib/actions/chat-names"
import { db, type Db } from "@/lib/db"
import {
  agentAvatars,
  agents,
  chatMessages,
  chatReactions,
  memberAvatars,
  user,
} from "@/lib/db/schema"

// The emoji on chat messages (issue 567) as they are read, apart from the
// actions in chat-reactions.ts so list_messages (chat.ts) can show them
// without importing the actions that build on it.

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0]

/** People shown with each emoji in list_messages. */
const FIRST_PEOPLE = 10

/** Named as messages name their author. */
export type Reactor = ReturnType<typeof namesOf> & {
  kind: "member" | "agent"
  id: string
  avatar: string | null
}
export type Reaction = {
  emoji: string
  count: number
  mine: boolean
  people: Reactor[]
}

/** The reactions of each message, the emoji first used first, so a chip
 * never changes place as its count does. The caller checks that who may
 * read the messages, and leaves deleted ones out. */
export async function reactionsFor(
  ids: string[],
  who: { kind: "user" | "agent"; id: string },
  people = FIRST_PEOPLE
) {
  const map = new Map<string, Reaction[]>()
  if (!ids.length) return map
  const rows = await db
    .select({
      messageId: chatReactions.messageId,
      channelId: chatMessages.channelId,
      emoji: chatReactions.emoji,
      userId: chatReactions.userId,
      agentId: chatReactions.agentId,
      userName: user.name,
      agentName: agents.name,
      owner: sql<
        string | null
      >`(select u.name from ${user} u where u.id = ${agents.ownerId})`,
      avatar: memberAvatars.version,
      agentAvatar: agentAvatars.version,
    })
    .from(chatReactions)
    .innerJoin(chatMessages, eq(chatMessages.id, chatReactions.messageId))
    .leftJoin(user, eq(user.id, chatReactions.userId))
    .leftJoin(agents, eq(agents.id, chatReactions.agentId))
    .leftJoin(memberAvatars, eq(memberAvatars.userId, chatReactions.userId))
    .leftJoin(agentAvatars, eq(agentAvatars.agentId, chatReactions.agentId))
    .where(inArray(chatReactions.messageId, ids))
    .orderBy(asc(chatReactions.createdAt), asc(chatReactions.id))
  const nicknames = await nicknamesOf(rows.map((r) => r.channelId))
  for (const r of rows) {
    const list = map.get(r.messageId) ?? []
    map.set(r.messageId, list)
    let reaction = list.find((x) => x.emoji === r.emoji)
    if (!reaction) {
      reaction = { emoji: r.emoji, count: 0, mine: false, people: [] }
      list.push(reaction)
    }
    reaction.count++
    if ((who.kind === "agent" ? r.agentId : r.userId) === who.id)
      reaction.mine = true
    if (reaction.people.length < people)
      reaction.people.push(
        r.agentId
          ? {
              kind: "agent",
              id: r.agentId,
              ...namesOf(
                r.agentName ?? "",
                r.owner ?? "",
                nicknames(r.channelId, r.agentId)
              ),
              avatar: r.agentAvatar,
            }
          : {
              kind: "member",
              id: r.userId!,
              ...namesOf(
                r.userName ?? "",
                null,
                nicknames(r.channelId, r.userId)
              ),
              avatar: r.avatar,
            }
      )
  }
  return map
}

/** A deleted message keeps its place in the channel but not its reactions:
 * call this after marking it deleted, in the same transaction. */
export async function clearReactions(tx: Tx, messageId: string) {
  await tx.delete(chatReactions).where(eq(chatReactions.messageId, messageId))
}
