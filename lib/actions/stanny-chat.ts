import { createHash, randomBytes, timingSafeEqual } from "node:crypto"

import { and, desc, eq, isNull, sql } from "drizzle-orm"
import { z } from "zod"

import { sendChatMessage } from "@/lib/actions/chat"
import { type Actor, defineAction, Refusal } from "@/lib/actions/define"
import { clientRef } from "@/lib/actions/inbox-safety"
import type { InboxEvent } from "@/lib/actions/inbox-events"
import { chatOpenTo, stannyAgentId } from "@/lib/actions/stanny-open"
import { isLabMemberNow } from "@/lib/auth/member"
import { db } from "@/lib/db"
import {
  chatChannels,
  chatMembers,
  chatMessages,
  stannySessions,
  user,
} from "@/lib/db/schema"

// The text Stanny in a member's direct message with it (issue 596). A
// worker outside the portal hears the dm through the inbox stream (as the
// Stanny agent, with STANNY_WORKER_TOKEN), asks here for a short dm
// session for that one member and that one dm, reads the conversation and
// answers as Stanny. The worker token itself reads nothing but the stream;
// everything else goes through a session bound to one dm.

/** A dm session lives this long; the worker asks again after. */
export const DM_SESSION_MINUTES = 30
/** A session is made only while the member's last message is this new:
 * the worker acts because the member just wrote, never on its own. */
export const ANSWER_WITHIN_MINUTES = 10
/** Messages the worker reads back, newest last. */
const HISTORY = 40

const hash = (token: string) => createHash("sha256").update(token).digest("hex")

/** Whether a request carries the worker's token. Unset: no worker. */
export function isStannyWorker(request: Request) {
  const want = process.env.STANNY_WORKER_TOKEN ?? ""
  const got = /^Bearer (\S{1,256})$/i.exec(
    request.headers.get("authorization") ?? ""
  )?.[1]
  if (want.length < 32 || !got) return false
  const a = Buffer.from(hash(want))
  const b = Buffer.from(hash(got))
  return timingSafeEqual(a, b)
}

/** What the worker's stream carries: ids and kinds, never the text, so
 * its token reads no member's words; the session for one dm does. */
export function eventForStannyWorker(event: InboxEvent) {
  return {
    id: event.id,
    type: event.type,
    at: event.at,
    from: event.from ? { id: event.from.id } : null,
    agent: event.agent,
    chat: event.chat && {
      channel_id: event.chat.channel_id,
      channel_kind: event.chat.channel_kind,
      message_id: event.chat.message_id,
      seq: event.chat.seq,
    },
    notice: event.notice && {
      about: event.notice.about,
      kind: event.notice.kind,
    },
  }
}

/** The member in a dm with Stanny, or a refusal saying why there is none. */
async function stannyDmMember(channelId: string) {
  const stanny = await stannyAgentId()
  if (!stanny) throw new Refusal("沒有小昱宏")
  const [channel] = await db
    .select({ kind: chatChannels.kind, archivedAt: chatChannels.archivedAt })
    .from(chatChannels)
    .where(eq(chatChannels.id, channelId))
  if (!channel || channel.kind !== "dm") throw new Refusal("不是私訊")
  if (channel.archivedAt) throw new Refusal("私訊已封存")
  const parties = await db
    .select({
      userId: chatMembers.userId,
      agentId: chatMembers.agentId,
      username: user.username,
      name: user.name,
    })
    .from(chatMembers)
    .leftJoin(user, eq(user.id, chatMembers.userId))
    .where(eq(chatMembers.channelId, channelId))
  const people = parties.filter((p) => p.userId)
  if (!parties.some((p) => p.agentId === stanny) || people.length !== 1)
    throw new Refusal("不是成員跟小昱宏的私訊")
  // Nothing else may sit in it: no member's agent reads this dm.
  if (parties.some((p) => p.agentId && p.agentId !== stanny))
    throw new Refusal("這段私訊裡有別的 agent")
  return {
    id: people[0].userId!,
    username: people[0].username,
    name: people[0].name,
  }
}

/** For the worker: a session for the member of this Stanny dm, bound to
 * it. The member's older sessions for the dm end. */
export async function startStannyDmSession(channelId: string) {
  const member = await stannyDmMember(channelId)
  if (!chatOpenTo(member.username))
    throw new Refusal("小昱宏還沒開放給這位成員")
  if (!(await isLabMemberNow(member.id))) throw new Refusal("不是實驗室成員")
  // Only right after the member wrote: the newest message is theirs.
  const [last] = await db
    .select({
      authorUserId: chatMessages.authorUserId,
      fresh: sql<boolean>`${chatMessages.createdAt} > now() - make_interval(mins => ${ANSWER_WITHIN_MINUTES})`,
    })
    .from(chatMessages)
    .where(
      and(
        eq(chatMessages.channelId, channelId),
        isNull(chatMessages.system),
        isNull(chatMessages.deletedAt)
      )
    )
    .orderBy(desc(chatMessages.seq))
    .limit(1)
  if (last?.authorUserId !== member.id || !last.fresh)
    throw new Refusal("成員沒有剛傳的訊息要回")
  const token = "wst_" + randomBytes(32).toString("base64url")
  const [row] = await db.transaction(async (tx) => {
    await tx
      .update(stannySessions)
      .set({ revokedAt: sql`now()` })
      .where(
        and(
          eq(stannySessions.channelId, channelId),
          eq(stannySessions.surface, "dm"),
          isNull(stannySessions.revokedAt)
        )
      )
    await tx
      .delete(stannySessions)
      .where(
        and(
          eq(stannySessions.channelId, channelId),
          sql`${stannySessions.expiresAt} < now() - interval '1 day'`
        )
      )
    return tx
      .insert(stannySessions)
      .values({
        userId: member.id,
        tokenHash: hash(token),
        room: `dm:${channelId}`,
        surface: "dm",
        channelId,
        expiresAt: sql`now() + make_interval(mins => ${DM_SESSION_MINUTES})`,
      })
      .returning({ expiresAt: stannySessions.expiresAt })
  })
  return {
    token,
    expires_at: row.expiresAt,
    member: { id: member.id, username: member.username, name: member.name },
  }
}

/** The dm a Stanny dm session is bound to; anything else is refused. */
async function boundDm(actor: Actor) {
  if (actor.agent !== "stanny" || !actor.tokenId)
    throw new Refusal("只有小昱宏能用")
  const [row] = await db
    .select({
      surface: stannySessions.surface,
      channelId: stannySessions.channelId,
    })
    .from(stannySessions)
    .where(
      and(
        eq(stannySessions.id, actor.tokenId),
        eq(stannySessions.userId, actor.userId)
      )
    )
  if (row?.surface !== "dm" || !row.channelId)
    throw new Refusal("只有私訊裡的小昱宏能用")
  const member = await stannyDmMember(row.channelId)
  if (member.id !== actor.userId) throw new Refusal("不是這位成員的私訊")
  return row.channelId
}

export const listStannyDm = defineAction({
  name: "list_stanny_dm",
  title: "讀小昱宏私訊",
  description:
    "Stanny in a member's dm only: the last messages of that dm, oldest first, each from the member or from Stanny.",
  kind: "query",
  input: z.object({}),
  run: async (actor) => {
    const channelId = await boundDm(actor)
    const rows = await db
      .select({
        id: chatMessages.id,
        seq: chatMessages.seq,
        byStanny: sql<boolean>`${chatMessages.authorAgentId} is not null`,
        body: chatMessages.body,
        at: chatMessages.createdAt,
      })
      .from(chatMessages)
      .where(
        and(
          eq(chatMessages.channelId, channelId),
          isNull(chatMessages.system),
          isNull(chatMessages.deletedAt)
        )
      )
      .orderBy(desc(chatMessages.seq))
      .limit(HISTORY)
    return {
      channel_id: channelId,
      messages: rows.reverse().map((r) => ({
        id: r.id,
        seq: r.seq,
        from: r.byStanny ? ("stanny" as const) : ("member" as const),
        body: r.body,
        at: r.at,
      })),
    }
  },
})

export const postStannyReply = defineAction({
  name: "post_stanny_reply",
  title: "小昱宏回覆",
  description:
    "Stanny in a member's dm only: posts its answer in that dm, as Stanny. Pass client_ref so a retry does not post twice.",
  kind: "mutation",
  live: true,
  input: z.object({
    body: z.string().trim().min(1).max(5000),
    // The dm's id goes in front, so one ref in two dms is two replies.
    client_ref: clientRef.refine((ref) => !ref || ref.length <= 60, {
      message: "client_ref 最多 60 字",
    }),
  }),
  run: async (actor, input) => {
    const channelId = await boundDm(actor)
    const stanny = (await stannyAgentId())!
    // Written as the Stanny agent, the way an agent posts in a dm it is in.
    const asStanny: Actor = {
      userId: actor.userId,
      via: "api",
      agent: "account",
      agentId: stanny,
      client: "Stanny",
    }
    const sent = await sendChatMessage.run(
      asStanny,
      sendChatMessage.input.parse({
        channel_id: channelId,
        body: input.body,
        client_ref: input.client_ref && `${channelId}:${input.client_ref}`,
      })
    )
    return { message_id: sent.message_id, duplicate: sent.duplicate }
  },
})
