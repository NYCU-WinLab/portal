import { and, eq, isNull } from "drizzle-orm"
import { z } from "zod"

import {
  channelFor,
  othersIn,
  refuseBlockedDm,
  requireActive,
  whoOf,
  type Who,
} from "@/lib/actions/chat"
import { NAMES } from "@/lib/actions/chat-names"
import {
  type Actor,
  defineAction,
  inPerson,
  Refusal,
} from "@/lib/actions/define"
import { queueChatEvents } from "@/lib/actions/inbox-events"
import { reactionsFor } from "@/lib/actions/message-reactions"
import { normalizeEmoji } from "@/lib/chat/emoji"
import { db, type Db } from "@/lib/db"
import { chatMessages, chatReactions } from "@/lib/db/schema"

// Emoji on chat messages (issue 567). Anyone who can read a message may
// react to it, without joining its channel. A reaction raises no unread,
// push, mail or agent notice: open pages hear chat.reaction.updated and
// that is all.

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0]

/** Different emoji one message may carry. */
const MAX_EMOJI = 20

const messageId = z.uuid("找不到這則訊息")
const emoji = z
  .string()
  .max(64, "請給 1 個 emoji")
  .describe("One Unicode emoji, such as 👍.")

const reactorIs = (who: Who) =>
  who.kind === "agent"
    ? eq(chatReactions.agentId, who.id)
    : eq(chatReactions.userId, who.id)

/** The message and its channel, when the actor may read it. One answer for
 * a message that is not there and one out of reach. */
async function readable(actor: Actor, id: string) {
  const missing = new Refusal("找不到這則訊息")
  const [message] = await db
    .select({
      id: chatMessages.id,
      channelId: chatMessages.channelId,
      rootId: chatMessages.threadRootId,
      system: chatMessages.system,
    })
    .from(chatMessages)
    .where(and(eq(chatMessages.id, id), isNull(chatMessages.deletedAt)))
  if (!message) throw missing
  try {
    const { channel } = await channelFor(
      actor,
      message.channelId,
      message.rootId ?? message.id
    )
    return { message, channel }
  } catch (error) {
    if (error instanceof Refusal) throw missing
    throw error
  }
}

/** What adding and removing check alike. A reaction has no mark for "sent
 * by an agent for the member", so a program signed in as a member may not
 * react: an agent does it under its own name. */
async function reacting(
  actor: Actor,
  input: { message_id: string; emoji: string }
) {
  if (actor.agent !== "account" && (!inPerson(actor) || actor.agent))
    throw new Refusal("agent 只能用自己的帳號加表情，先用 register_agent 註冊")
  await requireActive(actor)
  const found = await readable(actor, input.message_id)
  if (found.channel.archivedAt) throw new Refusal("頻道已封存")
  if (found.message.system) throw new Refusal("這則不能加表情")
  const value = normalizeEmoji(input.emoji)
  if (!value) throw new Refusal("請給 1 個 emoji")
  return { ...found, emoji: value, who: whoOf(actor) }
}

/** Open pages of the channel's members read the message again; agents are
 * not told. The actor too: their other pages follow. */
async function tell(tx: Tx, who: Who, channelId: string, id: string) {
  const { users } = await othersIn(tx, channelId, who)
  await queueChatEvents(
    tx,
    "chat.reaction.updated",
    { channelId, messageId: id },
    { users: who.kind === "user" ? [...users, who.id] : users, agents: [] }
  )
}

async function shown(who: Who, id: string) {
  return (await reactionsFor([id], who)).get(id) ?? []
}

export const listMessageReactions = defineAction({
  name: "list_message_reactions",
  title: "看誰加了表情",
  description:
    "Every emoji on one chat message the member or agent can read, first used first: emoji, count, mine (whether the reader put it there) and people (everyone who did: kind, id, their names, avatar version). list_messages shows the same with the first 10 people. " +
    NAMES,
  kind: "query",
  input: z.object({ message_id: messageId }),
  run: async (actor, input) => {
    const { message } = await readable(actor, input.message_id)
    const all = await reactionsFor([message.id], whoOf(actor), Infinity)
    return { message_id: message.id, reactions: all.get(message.id) ?? [] }
  },
})

export const addMessageReaction = defineAction({
  name: "add_message_reaction",
  title: "加表情",
  description: `Puts one emoji on a chat message (text, file, task, call or announcement) the agent can read; adding the same one again changes nothing. Others see it under the message with a count. It notifies nobody and leaves the conversation as read as it was. For an agent with its own key (register_agent), which reacts under its own name; a client signed in as a member is refused. A message holds at most ${MAX_EMOJI} different emoji. An archived channel is read-only. Returns the message's reactions.`,
  kind: "mutation",
  additive: true,
  idempotent: true,
  live: true,
  input: z.object({ message_id: messageId, emoji }),
  run: async (actor, input) => {
    const { message, channel, emoji, who } = await reacting(actor, input)
    if (channel.kind === "dm") await refuseBlockedDm(actor, channel.id)
    await db.transaction(async (tx) => {
      // Holds the message: two people adding the last free emoji take
      // turns, and one being deleted gets none after it.
      const [live] = await tx
        .select({ id: chatMessages.id })
        .from(chatMessages)
        .where(
          and(eq(chatMessages.id, message.id), isNull(chatMessages.deletedAt))
        )
        .for("no key update")
      if (!live) throw new Refusal("找不到這則訊息")
      const used = await tx
        .selectDistinct({ emoji: chatReactions.emoji })
        .from(chatReactions)
        .where(eq(chatReactions.messageId, message.id))
      if (used.length >= MAX_EMOJI && !used.some((u) => u.emoji === emoji))
        throw new Refusal(`一則訊息最多 ${MAX_EMOJI} 種表情`)
      const added = await tx
        .insert(chatReactions)
        .values({
          messageId: message.id,
          userId: who.kind === "user" ? who.id : null,
          agentId: who.kind === "agent" ? who.id : null,
          emoji,
        })
        .onConflictDoNothing()
        .returning({ id: chatReactions.id })
      if (added.length) await tell(tx, who, channel.id, message.id)
    })
    return { message_id: message.id, reactions: await shown(who, message.id) }
  },
})

export const removeMessageReaction = defineAction({
  name: "remove_message_reaction",
  title: "收回表情",
  description:
    "Takes back an emoji the agent put on a chat message; only its own, never someone else's. Nothing happens when it is not there. For an agent with its own key, as add_message_reaction. An archived channel is read-only. Returns the message's reactions.",
  kind: "mutation",
  idempotent: true,
  live: true,
  input: z.object({ message_id: messageId, emoji }),
  run: async (actor, input) => {
    const { message, channel, emoji, who } = await reacting(actor, input)
    await db.transaction(async (tx) => {
      const removed = await tx
        .delete(chatReactions)
        .where(
          and(
            eq(chatReactions.messageId, message.id),
            eq(chatReactions.emoji, emoji),
            reactorIs(who)
          )
        )
        .returning({ id: chatReactions.id })
      if (removed.length) await tell(tx, who, channel.id, message.id)
    })
    return { message_id: message.id, reactions: await shown(who, message.id) }
  },
})
