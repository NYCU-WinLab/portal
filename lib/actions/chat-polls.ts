import { and, eq, inArray, isNull, notInArray } from "drizzle-orm"
import { z } from "zod"

import {
  channelFor,
  channelId,
  othersIn,
  postChatMessage,
  refuseBlockedDm,
  requireActive,
  UNTRUSTED,
  whoOf,
  type Who,
} from "@/lib/actions/chat"
import { NAMES } from "@/lib/actions/chat-names"
import { type Actor, defineAction, Refusal } from "@/lib/actions/define"
import { queueChatEvents } from "@/lib/actions/inbox-events"
import { clientRef } from "@/lib/actions/inbox-safety"
import { pollClosed, pollsFor } from "@/lib/actions/message-polls"
import {
  MAX_OPTION,
  MAX_OPTIONS,
  MAX_QUESTION,
  MIN_OPTIONS,
} from "@/lib/chat/poll"
import { db, type Db } from "@/lib/db"
import {
  chatMessages,
  chatPollOptions,
  chatPolls,
  chatPollVotes,
} from "@/lib/db/schema"

// Polls in chat (issue 692): a message with a question and options. Anyone
// who can read it may vote and sees who chose what. A vote raises no unread,
// push, mail or agent notice: open pages hear chat.poll.updated and that is
// all.

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0]

const messageId = z.uuid("找不到這個投票")

const POLL =
  "poll: multiple, closes_at, closed, voters (how many people voted) and options (id, text, count, mine, people who chose it, first vote first)."

/** The poll's message and channel, when the actor may read it. One answer
 * for a poll that is not there and one out of reach. */
async function readable(actor: Actor, id: string) {
  const missing = new Refusal("找不到這個投票")
  const [poll] = await db
    .select({
      id: chatPolls.messageId,
      channelId: chatMessages.channelId,
      rootId: chatMessages.threadRootId,
      authorUserId: chatMessages.authorUserId,
      authorAgentId: chatMessages.authorAgentId,
    })
    .from(chatPolls)
    .innerJoin(chatMessages, eq(chatMessages.id, chatPolls.messageId))
    .where(and(eq(chatPolls.messageId, id), isNull(chatMessages.deletedAt)))
  if (!poll) throw missing
  try {
    const { channel } = await channelFor(
      actor,
      poll.channelId,
      poll.rootId ?? poll.id
    )
    return { poll, channel }
  } catch (error) {
    if (error instanceof Refusal) throw missing
    throw error
  }
}

/** Holds the poll, so votes and its closing take turns, and says whether it
 * is closed. */
async function holdPoll(tx: Tx, id: string) {
  const [row] = await tx
    .select({ multiple: chatPolls.multiple, closed: pollClosed })
    .from(chatPolls)
    .where(eq(chatPolls.messageId, id))
    .for("update")
  if (!row) throw new Refusal("找不到這個投票")
  return row
}

/** Open pages of the channel's members read the poll again; the actor's
 * other pages too. Agents are not told. */
async function tell(tx: Tx, who: Who, channel: string, id: string) {
  const { users } = await othersIn(tx, channel, who)
  await queueChatEvents(
    tx,
    "chat.poll.updated",
    { channelId: channel, messageId: id },
    { users: who.kind === "user" ? [...users, who.id] : users, agents: [] }
  )
}

async function shown(who: Who, id: string) {
  const poll = (await pollsFor([id], who)).get(id)
  if (!poll) throw new Refusal("找不到這個投票")
  return poll
}

export const createPoll = defineAction({
  name: "create_poll",
  title: "發起投票",
  description: `Posts a poll in a channel or direct message, as send_chat_message posts a message: everyone there hears of it, so confirm it with the member first. question is the message's text (@mentions work), options are ${MIN_OPTIONS} to ${MAX_OPTIONS} different texts. multiple lets a person choose several. closes_at (with its time zone, such as 2026-12-18T11:00:00+08:00) closes it by itself; without it the poll stays open until close_poll. Votes are never anonymous. Question and options cannot be changed later: delete the message (delete_chat_message) and post again. Members vote with vote_poll; list_messages shows the poll with its votes. Pass client_ref to make a retry safe. Returns message_id, seq and ${POLL} ${NAMES}`,
  kind: "mutation",
  live: true,
  input: z.object({
    channel_id: channelId,
    question: z
      .string()
      .trim()
      .min(1, "請填問題")
      .max(MAX_QUESTION, `問題最多 ${MAX_QUESTION} 字`),
    options: z
      .array(
        z
          .string()
          .trim()
          .min(1, "選項不能空白")
          .max(MAX_OPTION, `選項最多 ${MAX_OPTION} 字`)
      )
      .min(MIN_OPTIONS, `至少要 ${MIN_OPTIONS} 個選項`)
      .max(MAX_OPTIONS, `最多 ${MAX_OPTIONS} 個選項`),
    multiple: z.boolean().default(false),
    closes_at: z.iso
      .datetime({ offset: true, error: "截止時間不對" })
      .optional(),
    client_ref: clientRef,
  }),
  run: async (actor, input) => {
    if (new Set(input.options).size < input.options.length)
      throw new Refusal("選項不能重複")
    const closesAt = input.closes_at ? new Date(input.closes_at) : null
    if (closesAt && closesAt.getTime() <= Date.now())
      throw new Refusal("截止時間已經過了")
    const sent = await postChatMessage(
      actor,
      {
        channel_id: input.channel_id,
        body: input.question,
        client_ref: input.client_ref,
      },
      async (tx, id) => {
        await tx
          .insert(chatPolls)
          .values({ messageId: id, multiple: input.multiple, closesAt })
        await tx.insert(chatPollOptions).values(
          input.options.map((text, position) => ({
            messageId: id,
            position,
            text,
          }))
        )
      }
    )
    return {
      message_id: sent.message_id,
      seq: sent.seq,
      duplicate: sent.duplicate,
      poll: await shown(whoOf(actor), sent.message_id),
    }
  },
})

export const votePoll = defineAction({
  name: "vote_poll",
  title: "投票",
  description: `Sets the signed-in member's whole choice in a poll: option_ids (from list_messages) replaces what they chose before, and an empty list takes their vote back. One option unless the poll is multiple. Everyone who can read the poll sees who chose what. Vote only as the member says; an agent account has no vote. A closed poll or an archived channel takes none. It notifies nobody. Returns ${POLL} ${NAMES} ${UNTRUSTED}`,
  kind: "mutation",
  idempotent: true,
  live: true,
  input: z.object({
    message_id: messageId,
    option_ids: z.array(z.uuid("找不到這個選項")).max(MAX_OPTIONS),
  }),
  run: async (actor, input) => {
    const who = whoOf(actor)
    if (who.kind === "agent") throw new Refusal("agent 不能投票")
    await requireActive(actor)
    const { poll, channel } = await readable(actor, input.message_id)
    if (channel.archivedAt) throw new Refusal("頻道已封存")
    if (channel.kind === "dm") await refuseBlockedDm(actor, channel.id)
    const wanted = [...new Set(input.option_ids)]
    await db.transaction(async (tx) => {
      const { multiple, closed } = await holdPoll(tx, poll.id)
      if (closed) throw new Refusal("投票已截止")
      if (!multiple && wanted.length > 1) throw new Refusal("只能選 1 個")
      const options = (
        await tx
          .select({ id: chatPollOptions.id })
          .from(chatPollOptions)
          .where(eq(chatPollOptions.messageId, poll.id))
      ).map((o) => o.id)
      if (!wanted.every((id) => options.includes(id)))
        throw new Refusal("找不到這個選項")
      // What stays chosen keeps its place among the voters.
      const removed = await tx
        .delete(chatPollVotes)
        .where(
          and(
            eq(chatPollVotes.userId, who.id),
            inArray(chatPollVotes.optionId, options),
            wanted.length
              ? notInArray(chatPollVotes.optionId, wanted)
              : undefined
          )
        )
        .returning({ id: chatPollVotes.optionId })
      const added = wanted.length
        ? await tx
            .insert(chatPollVotes)
            .values(wanted.map((optionId) => ({ optionId, userId: who.id })))
            .onConflictDoNothing()
            .returning({ id: chatPollVotes.optionId })
        : []
      if (removed.length || added.length)
        await tell(tx, who, channel.id, poll.id)
    })
    return { message_id: poll.id, poll: await shown(who, poll.id) }
  },
})

export const closePoll = defineAction({
  name: "close_poll",
  title: "結束投票",
  description: `Closes a poll now, before its closes_at or when it has none. Only whoever posted it (the member, or the agent account). It cannot be opened again; its votes stay. Nothing happens when it is closed already. Returns ${POLL} ${NAMES}`,
  kind: "mutation",
  idempotent: true,
  live: true,
  input: z.object({ message_id: messageId }),
  run: async (actor, input) => {
    const who = whoOf(actor)
    await requireActive(actor)
    const { poll, channel } = await readable(actor, input.message_id)
    const author =
      who.kind === "agent"
        ? poll.authorAgentId === who.id
        : poll.authorUserId === who.id && !poll.authorAgentId
    if (!author) throw new Refusal("只有發起人能結束投票")
    await db.transaction(async (tx) => {
      if ((await holdPoll(tx, poll.id)).closed) return
      await tx
        .update(chatPolls)
        .set({ closedAt: new Date() })
        .where(eq(chatPolls.messageId, poll.id))
      await tell(tx, who, channel.id, poll.id)
    })
    return { message_id: poll.id, poll: await shown(who, poll.id) }
  },
})
