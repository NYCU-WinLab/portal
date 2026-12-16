import { asc, eq, inArray, sql } from "drizzle-orm"

import { namesOf, nicknamesOf } from "@/lib/actions/chat-names"
import { db, type Db } from "@/lib/db"
import {
  chatMessages,
  chatPollOptions,
  chatPolls,
  chatPollVotes,
  memberAvatars,
  user,
} from "@/lib/db/schema"

// Polls (issue 692) as they are read, apart from the actions in
// chat-polls.ts so list_messages (chat.ts) can show them without importing
// the actions that build on it.

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0]

type Voter = ReturnType<typeof namesOf> & { id: string; avatar: string | null }

export type ShownPoll = {
  multiple: boolean
  closes_at: string | null
  closed: boolean
  /** People who voted, each once. */
  voters: number
  options: {
    id: string
    text: string
    count: number
    mine: boolean
    people: Voter[]
  }[]
}

/** Closed by its author or by its time, on the database's clock. */
export const pollClosed = sql<boolean>`(${chatPolls.closedAt} is not null or coalesce(${chatPolls.closesAt} <= now(), false))`

/** The polls of these messages, who voted for what in the order they did.
 * The caller checks that who may read the messages. */
export async function pollsFor(
  ids: string[],
  who: { kind: "user" | "agent"; id: string }
) {
  const map = new Map<string, ShownPoll>()
  if (!ids.length) return map
  const polls = await db
    .select({
      id: chatPolls.messageId,
      channelId: chatMessages.channelId,
      multiple: chatPolls.multiple,
      closesAt: chatPolls.closesAt,
      closed: pollClosed,
    })
    .from(chatPolls)
    .innerJoin(chatMessages, eq(chatMessages.id, chatPolls.messageId))
    .where(inArray(chatPolls.messageId, ids))
  if (!polls.length) return map
  const found = polls.map((p) => p.id)
  const [options, votes, nicknames] = await Promise.all([
    db
      .select()
      .from(chatPollOptions)
      .where(inArray(chatPollOptions.messageId, found))
      .orderBy(asc(chatPollOptions.position)),
    db
      .select({
        optionId: chatPollVotes.optionId,
        id: user.id,
        name: user.name,
        avatar: memberAvatars.version,
      })
      .from(chatPollVotes)
      .innerJoin(
        chatPollOptions,
        eq(chatPollOptions.id, chatPollVotes.optionId)
      )
      .innerJoin(user, eq(user.id, chatPollVotes.userId))
      .leftJoin(memberAvatars, eq(memberAvatars.userId, user.id))
      .where(inArray(chatPollOptions.messageId, found))
      .orderBy(asc(chatPollVotes.createdAt), asc(user.id)),
    nicknamesOf(polls.map((p) => p.channelId)),
  ])
  for (const p of polls) {
    const shown = options
      .filter((o) => o.messageId === p.id)
      .map((o) => {
        const people = votes
          .filter((v) => v.optionId === o.id)
          .map((v) => ({
            id: v.id,
            ...namesOf(v.name, null, nicknames(p.channelId, v.id)),
            avatar: v.avatar,
          }))
        return {
          id: o.id,
          text: o.text,
          count: people.length,
          mine: who.kind === "user" && people.some((v) => v.id === who.id),
          people,
        }
      })
    map.set(p.id, {
      multiple: p.multiple,
      closes_at: p.closesAt?.toISOString() ?? null,
      closed: p.closed,
      voters: new Set(shown.flatMap((o) => o.people.map((v) => v.id))).size,
      options: shown,
    })
  }
  return map
}

export async function isPoll(messageId: string) {
  const [row] = await db
    .select({ id: chatPolls.messageId })
    .from(chatPolls)
    .where(eq(chatPolls.messageId, messageId))
  return !!row
}

/** A deleted message keeps its place but not its poll: call this after
 * marking it deleted, in the same transaction. */
export async function clearPoll(tx: Tx, messageId: string) {
  await tx.delete(chatPolls).where(eq(chatPolls.messageId, messageId))
}
