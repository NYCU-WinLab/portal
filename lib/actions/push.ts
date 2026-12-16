// Web push (issue 518): direct messages, @mentions, tasks given to a member
// and mailed announcements reach the member's devices. queuePush runs in
// the transaction that caused it; the sender in the server process reads
// the text when it sends, so a message read or deleted meanwhile is not
// pushed, and every push it sends shows a notification (iOS drops a
// subscription whose push shows none). The lock screen shows the text only
// when the member turned push_preview on; otherwise who wrote, not what.
import { and, eq, inArray, isNull, or, sql } from "drizzle-orm"
import { z } from "zod"

import { onChange } from "@/lib/actions/changes"
import { getUnread } from "@/lib/actions/chat"
import { namesOf, nicknamesOf } from "@/lib/actions/chat-names"
import { plainText } from "@/lib/actions/cards"
import { defineAction, Refusal, runAction } from "@/lib/actions/define"
import { db, type Db } from "@/lib/db"
import { user } from "@/lib/db/auth-schema"
import { chatCalls } from "@/lib/db/chat-calls"
import { agents, chatChannels, chatMembers, chatMessages } from "@/lib/db/chat"
import { announcements } from "@/lib/db/bulletin"
import { inboxSettings } from "@/lib/db/inbox"
import { pushQueue, pushSubscriptions } from "@/lib/db/push"
import { emitErrorLog } from "@/lib/otel"
import {
  type PushPayload,
  pushConfigured,
  pushEndpointAllowed,
  pushPublicKey,
  sendPush,
} from "@/lib/web-push"

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0]
export type PushKind = "dm" | "mention" | "task" | "announcement"

/** Queues one push per member for one message or announcement; a second
 * kind for the same one (a mention in a dm) is dropped. */
export async function queuePush(
  tx: Db | Tx,
  kind: PushKind,
  refId: string,
  userIds: string[]
) {
  const ids = [...new Set(userIds)]
  if (!ids.length) return
  await tx
    .insert(pushQueue)
    .values(ids.map((userId) => ({ userId, kind, refId })))
    .onConflictDoNothing()
}

// ---- Devices ----

const device = z.string().trim().min(1).max(60)

export const listPushDevices = defineAction({
  name: "list_push_devices",
  title: "看通知裝置",
  description:
    "The member's devices that get push notifications (direct messages, @mentions, tasks given to them, mailed announcements): id, device name, when it was added and when a push last reached it. available is false while the portal has no push key; public_key is what a browser subscribes with. Whether the lock screen shows the text is push_preview in get_inbox_settings.",
  kind: "query",
  input: z.object({}),
  run: async (actor) => {
    const rows = await db
      .select({
        id: pushSubscriptions.id,
        device: pushSubscriptions.device,
        endpoint: pushSubscriptions.endpoint,
        createdAt: pushSubscriptions.createdAt,
        lastSuccessAt: pushSubscriptions.lastSuccessAt,
      })
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.userId, actor.userId))
      .orderBy(pushSubscriptions.createdAt)
    return {
      available: pushConfigured(),
      public_key: pushPublicKey(),
      devices: rows.map((r) => ({
        id: r.id,
        device: r.device,
        // Lets a page tell which row is the browser it runs in.
        endpoint: actor.via === "web" ? r.endpoint : undefined,
        added_at: r.createdAt.toISOString(),
        last_push_at: r.lastSuccessAt?.toISOString() ?? null,
      })),
    }
  },
})

export const addPushDevice = defineAction({
  name: "add_push_device",
  title: "開啟這台裝置的通知",
  description:
    "Saves this browser's push subscription for the signed-in member. A browser that another member subscribed before is taken over.",
  kind: "mutation",
  idempotent: true,
  mcpExcludedBecause:
    "A push subscription comes only from the browser that will show the notifications.",
  input: z.object({
    endpoint: z.string().url().startsWith("https://").max(1000),
    p256dh: z.string().min(1).max(200),
    auth: z.string().min(1).max(100),
    device,
  }),
  run: async (actor, input) => {
    if (!pushConfigured()) throw new Refusal("通知還沒開放")
    if (!pushEndpointAllowed(input.endpoint))
      throw new Refusal("這不是瀏覽器的通知服務")
    const values = {
      userId: actor.userId,
      endpoint: input.endpoint,
      p256dh: input.p256dh,
      auth: input.auth,
      device: input.device,
    }
    const [row] = await db
      .insert(pushSubscriptions)
      .values(values)
      .onConflictDoUpdate({
        target: pushSubscriptions.endpoint,
        set: { ...values, createdAt: sql`now()`, lastSuccessAt: null },
      })
      .returning({ id: pushSubscriptions.id })
    return { id: row.id }
  },
})

export const removePushDevice = defineAction({
  name: "remove_push_device",
  title: "移除通知裝置",
  description:
    "Stops push notifications to one of the member's devices, by id from list_push_devices (or, from the browser itself, by its endpoint). The device can turn them on again.",
  kind: "mutation",
  idempotent: true,
  input: z
    .object({
      id: z.string().uuid().optional(),
      endpoint: z.string().max(1000).optional(),
    })
    .refine((i) => !!i.id !== !!i.endpoint, "Give id or endpoint, not both"),
  run: async (actor, input) => {
    const removed = await db
      .delete(pushSubscriptions)
      .where(
        and(
          eq(pushSubscriptions.userId, actor.userId),
          input.id
            ? eq(pushSubscriptions.id, input.id)
            : eq(pushSubscriptions.endpoint, input.endpoint!)
        )
      )
      .returning({ id: pushSubscriptions.id })
    return { removed: removed.length }
  },
})

// ---- Sender ----

/** Older than this, a push is dropped: the member has moved on. */
const STALE_MS = 6 * 60 * 60 * 1000

const preview = (text: string) => {
  const flat = text.replace(/\s+/g, " ").trim()
  return [...flat].length > 120 ? [...flat].slice(0, 119).join("") + "…" : flat
}

type Item = typeof pushQueue.$inferSelect

/** What one queued push says, or null when it should not go out. */
async function compose(
  item: Item,
  showText: boolean
): Promise<PushPayload | null> {
  if (Date.now() - item.createdAt.getTime() > STALE_MS) return null
  if (item.kind === "announcement") {
    const [post] = await db
      .select({ title: announcements.title })
      .from(announcements)
      .where(eq(announcements.id, item.refId))
    if (!post) return null
    return {
      title: "公告",
      body: showText ? preview(post.title) : "有新公告",
      url: "/bulletin",
      tag: `announcement:${item.refId}`,
    }
  }
  const [m] = await db
    .select({
      channelId: chatMessages.channelId,
      seq: chatMessages.seq,
      rootId: chatMessages.threadRootId,
      title: chatMessages.threadTitle,
      body: chatMessages.body,
      refs: chatMessages.refs,
      deletedAt: chatMessages.deletedAt,
      kind: chatChannels.kind,
      channel: chatChannels.name,
      author: user.name,
      agent: agents.name,
      authorId: sql<
        string | null
      >`coalesce(${chatMessages.authorAgentId}, ${chatMessages.authorUserId})`,
      owner: sql<
        string | null
      >`(select u.name from users u where u.id = ${agents.ownerId})`,
      notify: chatMembers.notify,
      lastRead: chatMembers.lastReadSeq,
    })
    .from(chatMessages)
    .innerJoin(chatChannels, eq(chatChannels.id, chatMessages.channelId))
    .leftJoin(user, eq(user.id, chatMessages.authorUserId))
    .leftJoin(agents, eq(agents.id, chatMessages.authorAgentId))
    .leftJoin(
      chatMembers,
      and(
        eq(chatMembers.channelId, chatMessages.channelId),
        eq(chatMembers.userId, item.userId)
      )
    )
    .where(eq(chatMessages.id, item.refId))
  if (!m || m.deletedAt) return null
  // A muted channel stays quiet, except for a task given to the member.
  if (m.notify === "none" && item.kind !== "task") return null
  // Already read on another device.
  if (m.lastRead !== null && m.lastRead >= m.seq) return null
  const text = plainText(m.body, m.refs)
  const nicknames = await nicknamesOf([m.channelId])
  const names = namesOf(
    m.agent ?? m.author ?? "已離開的成員",
    m.agent === null ? null : (m.owner ?? ""),
    nicknames(m.channelId, m.authorId)
  )
  const who = names.display_name
  // The note leads the text: a title has no second style.
  const said = (text: string) => (names.note ? `${names.note}\n${text}` : text)
  // A reply opens at itself, its quote above it.
  const url = `/chat/${m.channelId}` + (m.rootId ? `?m=${m.seq}` : "")
  const tag = `chat:${m.channelId}`
  if (item.kind === "task")
    return {
      title: who,
      body: said(showText ? preview(m.title ?? text) : "派了工作給你"),
      url: `/chat/${m.channelId}?m=${m.seq}`,
      tag,
    }
  if (item.kind === "mention" && m.kind !== "dm")
    return {
      title: m.channel ? `${who}，#${m.channel}` : who,
      body: said(showText ? preview(text) : "在訊息裡提到你"),
      url,
      tag,
    }
  // The message that announced a direct-message call still going on: the
  // push opens the call. Its row may not name the message yet.
  const [call] = m.authorId
    ? await db
        .select({ id: chatCalls.id })
        .from(chatCalls)
        .where(
          and(
            eq(chatCalls.channelId, m.channelId),
            eq(chatCalls.startedBy, m.authorId),
            isNull(chatCalls.endedAt),
            or(eq(chatCalls.messageId, item.refId), isNull(chatCalls.messageId))
          )
        )
    : []
  if (call)
    return {
      title: who,
      body: said("來電"),
      url: `/chat/${m.channelId}?call=${call.id}`,
      tag,
    }
  return {
    title: who,
    body: said(showText ? preview(text) : "傳了訊息給你"),
    url,
    tag,
  }
}

/** Takes up to 50 queued pushes (deleted as they are taken, so two
 * processes never send one twice) and sends each to the member's devices. */
export async function sendQueued() {
  for (;;) {
    const taken = await db.transaction(async (tx) => {
      const rows = await tx.execute<{ id: number }>(sql`
        select id from ${pushQueue} order by id limit 50
        for update skip locked`)
      if (!rows.rows.length) return []
      return tx
        .delete(pushQueue)
        .where(
          inArray(
            pushQueue.id,
            rows.rows.map((r) => Number(r.id))
          )
        )
        .returning()
    })
    if (!taken.length) return
    const userIds = [...new Set(taken.map((t) => t.userId))]
    const [targets, settings] = await Promise.all([
      db
        .select()
        .from(pushSubscriptions)
        .where(inArray(pushSubscriptions.userId, userIds)),
      db
        .select({
          id: inboxSettings.userId,
          preview: inboxSettings.pushPreview,
        })
        .from(inboxSettings)
        .where(inArray(inboxSettings.userId, userIds)),
    ])
    const showText = new Set(settings.filter((s) => s.preview).map((s) => s.id))
    for (const item of taken) {
      const mine = targets.filter((t) => t.userId === item.userId)
      if (!mine.length) continue
      const composed = await compose(item, showText.has(item.userId))
      if (!composed) continue
      // The icon's number as of this push, the header's count.
      const unread = await runAction(
        getUnread,
        { userId: item.userId, via: "web" },
        {}
      ).catch(() => null)
      const payload = { ...composed, badge: unread?.count }
      for (const target of mine) {
        const result = await sendPush(target, payload)
        if (result === "sent")
          await db
            .update(pushSubscriptions)
            .set({ lastSuccessAt: sql`now()` })
            .where(eq(pushSubscriptions.id, target.id))
        else if (result === "gone")
          await db
            .delete(pushSubscriptions)
            .where(eq(pushSubscriptions.id, target.id))
        else
          emitErrorLog(new Error(`push failed: ${result.failed}`), {
            "push.subscription": target.id,
          })
      }
    }
  }
}

/** Sends after every change that may have queued a push, and once a
 * minute in case a notice was missed. Off while push has no key. */
export async function startPushSender() {
  if (!pushConfigured()) return
  let running = false
  let again = false
  const run = async () => {
    if (running) return void (again = true)
    running = true
    try {
      do {
        again = false
        await sendQueued()
      } while (again)
    } catch (error) {
      emitErrorLog(error, { "push.sender": "run" })
    } finally {
      running = false
    }
  }
  await onChange((action) => {
    if (action.startsWith("progress:")) return
    void run()
  }).catch(() => {})
  setInterval(() => void run(), 60_000).unref()
  void run()
}
