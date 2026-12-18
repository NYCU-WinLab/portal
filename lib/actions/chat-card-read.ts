import { eq } from "drizzle-orm"
import { z } from "zod"

import { cardActions } from "@/lib/actions/cards"
import { channelFor } from "@/lib/actions/chat"
import { defineAction, Refusal } from "@/lib/actions/define"
import { boundQuestion } from "@/lib/actions/stanny-channel"
import { db } from "@/lib/db"
import { chatMessages } from "@/lib/db/schema"
import { type CardKind, cardKinds, hrefOf } from "@/lib/chat/refs"

// Reading the object behind a card (issue 711). An agent account may run
// only AGENT_ACTIONS, so it cannot call get_photo or get_bento_order; this
// is its one path to them, and only for a ref on a message it can read, so
// a key never reaches an object by id that nobody showed it. The object's
// own get action runs with the agent's actor: its owner's rights, never
// their admin rights (an agent holds none), so the owner's page is the
// ceiling.

/** What Stanny may read in a channel, where everyone sees its answer:
 * only what every member may see anyway. */
export const CHANNEL_CARD_KINDS: readonly CardKind[] = [
  "bento",
  "music",
  "wiki",
  "playlist",
]

export const getCard = defineAction({
  name: "get_card",
  title: "讀卡片",
  description:
    "The portal object behind a card on a chat message (refs on list_messages: kind and id), read with the caller's own rights: kind, id, href, card (the title and lines the card shows) and object (what the object's own get tool returns). For an agent account it is the way to read a card; the ref must be on a message it can read.",
  kind: "query",
  input: z.object({
    message_id: z.uuid("找不到這則訊息"),
    kind: z.enum(cardKinds),
    id: z.string().trim().min(1).max(300),
  }),
  run: async (actor, input) => {
    const [message] = await db
      .select({
        id: chatMessages.id,
        channelId: chatMessages.channelId,
        threadRootId: chatMessages.threadRootId,
        refs: chatMessages.refs,
        deletedAt: chatMessages.deletedAt,
      })
      .from(chatMessages)
      .where(eq(chatMessages.id, input.message_id))
    if (!message || message.deletedAt) throw new Refusal("找不到這則訊息")
    if (actor.agent === "stanny") {
      // Only the question and what it answers, and only lab-wide kinds.
      const q = await boundQuestion(actor)
      if (message.id !== q.messageId && message.id !== q.rootId)
        throw new Refusal("找不到這則訊息")
      if (!CHANNEL_CARD_KINDS.includes(input.kind))
        throw new Refusal("頻道裡不能讀這種卡片")
    } else
      await channelFor(
        actor,
        message.channelId,
        message.threadRootId ?? message.id
      )
    if (!message.refs.some((r) => r.kind === input.kind && r.id === input.id))
      throw new Refusal("這則訊息沒有這張卡片")
    const action = cardActions().find((a) => a.card?.kind === input.kind)
    const card = action?.card
    if (!action || !card) throw new Refusal("讀不到這種卡片")
    // Run directly, not through runAction: an agent account may not call
    // the get action by name, and here it reads only what it was shown.
    const object = await action.run(
      actor,
      action.input.parse(card.input(input.id))
    )
    return {
      kind: input.kind,
      id: input.id,
      href: hrefOf(card.path, input.id),
      card: card.render(object, actor),
      object: object as unknown,
    }
  },
})
