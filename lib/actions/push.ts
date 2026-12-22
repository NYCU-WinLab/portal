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
import { account, user } from "@/lib/db/auth-schema"
import { chatCalls } from "@/lib/db/chat-calls"
import { agents, chatChannels, chatMembers, chatMessages } from "@/lib/db/chat"
import { announcements } from "@/lib/db/bulletin"
import { agentAvatars, memberAvatars } from "@/lib/db/avatars"
import { inboxSettings } from "@/lib/db/inbox"
import {
  apnsBadgeQueue,
  apnsDevices,
  pushQueue,
  pushSubscriptions,
} from "@/lib/db/push"
import { apnsConfigured, sendApns } from "@/lib/apns"
import { appSessionIds } from "@/lib/keycloak"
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

/** Waits this long after a read before the badge push, so a burst of
 * reads (a member going through channels) sends one. */
export const BADGE_DELAY_MS = 3_000

/** Queues a badge-only push to the member's iPhones (issue 801): call it
 * in the transaction of a change that may lower their unread count, such
 * as a read on the website. A member with no phone queues nothing; a row
 * already waiting keeps its time, so a burst coalesces. */
export async function queueBadge(tx: Db | Tx, userId: string) {
  await tx.execute(sql`
    insert into ${apnsBadgeQueue} (user_id, due_at)
    select ${userId}::uuid,
      now() + ${BADGE_DELAY_MS}::int * interval '1 millisecond'
    where exists (
      select 1 from ${apnsDevices} where ${apnsDevices.userId} = ${userId}::uuid)
    on conflict do nothing`)
}

// ---- Devices ----

const device = z.string().trim().min(1).max(60)

export const listPushDevices = defineAction({
  name: "list_push_devices",
  title: "看通知裝置",
  description:
    "The member's devices that get push notifications (direct messages, @mentions, tasks given to them, mailed announcements): id, device name, kind (browser, or app for the WinLab iPhone app), when it was added and when a push last reached it. available is false while the portal has no push key; public_key is what a browser subscribes with. Whether the lock screen shows the text is push_preview in get_inbox_settings.",
  kind: "query",
  input: z.object({}),
  run: async (actor) => {
    const apps = await db
      .select({
        id: apnsDevices.id,
        device: apnsDevices.device,
        createdAt: apnsDevices.createdAt,
        lastSuccessAt: apnsDevices.lastSuccessAt,
      })
      .from(apnsDevices)
      .where(eq(apnsDevices.userId, actor.userId))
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
      devices: [
        ...rows.map((r) => ({
          id: r.id,
          device: r.device,
          kind: "browser" as "browser" | "app",
          // Lets a page tell which row is the browser it runs in.
          endpoint: actor.via === "web" ? r.endpoint : undefined,
          added_at: r.createdAt.toISOString(),
          last_push_at: r.lastSuccessAt?.toISOString() ?? null,
        })),
        ...apps.map((r) => ({
          id: r.id,
          device: r.device,
          kind: "app" as "browser" | "app",
          endpoint: undefined,
          added_at: r.createdAt.toISOString(),
          last_push_at: r.lastSuccessAt?.toISOString() ?? null,
        })),
      ].sort((a, b) => a.added_at.localeCompare(b.added_at)),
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

export const addAppDevice = defineAction({
  name: "add_app_device",
  title: "開啟這支手機的通知",
  description:
    "Saves the lab's iOS app's push tokens for the signed-in member: token for notifications and voip_token for incoming calls, from the APNs server the build talks to. An install another member registered before is taken over.",
  kind: "mutation",
  idempotent: true,
  mcpExcludedBecause:
    "A push token comes only from the app on the device that will show the notifications.",
  input: z.object({
    token: z.string().regex(/^[0-9a-f]{64,200}$/),
    voip_token: z
      .string()
      .regex(/^[0-9a-f]{64,200}$/)
      .nullish(),
    server: z.enum(["sandbox", "production"]),
    device,
  }),
  run: async (actor, input) => {
    if (!apnsConfigured()) throw new Refusal("通知還沒開放")
    const values = {
      userId: actor.userId,
      token: input.token,
      voipToken: input.voip_token ?? null,
      server: input.server,
      device: input.device,
      sessionId: actor.session ?? null,
    }
    const id = await db.transaction(async (tx) => {
      // A VoIP token moves with its install: drop it from an older row.
      if (input.voip_token)
        await tx
          .update(apnsDevices)
          .set({ voipToken: null })
          .where(
            and(
              eq(apnsDevices.voipToken, input.voip_token),
              sql`${apnsDevices.token} <> ${input.token}`
            )
          )
      const [row] = await tx
        .insert(apnsDevices)
        .values(values)
        .onConflictDoUpdate({
          target: apnsDevices.token,
          set: { ...values, createdAt: sql`now()`, lastSuccessAt: null },
        })
        .returning({ id: apnsDevices.id })
      return row.id
    })
    return { id }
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
    const apps = input.id
      ? await db
          .delete(apnsDevices)
          .where(
            and(
              eq(apnsDevices.userId, actor.userId),
              eq(apnsDevices.id, input.id)
            )
          )
          .returning({ id: apnsDevices.id })
      : []
    return { removed: removed.length + apps.length }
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

/** Which chat message an app push is about and who sent it (issue 816), so
 * the app can reply or mark it read from the notification and show the
 * sender's picture. Only the app gets it; web push stays as it is. */
export type ChatPushInfo = {
  channel_id: string
  seq: number
  thread_root_id: string | null
  channel_kind: "dm" | "public" | "private"
  channel_name: string | null
  author: {
    id: string
    kind: "member" | "agent"
    display_name: string
    avatar: string | null
  } | null
}

/** The category of a chat push to the app: iOS shows the app's Reply and
 * Mark as read actions for it. */
export const CHAT_CATEGORY = "chat-message"

/** What one queued push says, or null when it should not go out. */
async function compose(
  item: Item,
  showText: boolean
): Promise<
  | (PushPayload & {
      call?: { id: string; channelId: string }
      chat?: ChatPushInfo
    })
  | null
> {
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
      authorAgentId: chatMessages.authorAgentId,
      avatar: sql<
        string | null
      >`coalesce(${agentAvatars.version}, ${memberAvatars.version})`,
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
      memberAvatars,
      eq(memberAvatars.userId, chatMessages.authorUserId)
    )
    .leftJoin(
      agentAvatars,
      eq(agentAvatars.agentId, chatMessages.authorAgentId)
    )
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
  const chat: ChatPushInfo = {
    channel_id: m.channelId,
    seq: m.seq,
    thread_root_id: m.rootId,
    channel_kind: m.kind as ChatPushInfo["channel_kind"],
    channel_name: m.kind === "dm" ? null : m.channel,
    author: m.authorId
      ? {
          id: m.authorId,
          kind: m.authorAgentId ? "agent" : "member",
          display_name: who,
          avatar: m.avatar,
        }
      : null,
  }
  if (item.kind === "task")
    return {
      title: who,
      body: said(showText ? preview(m.title ?? text) : "派了工作給你"),
      url: `/chat/${m.channelId}?m=${m.seq}`,
      tag,
      chat,
    }
  if (item.kind === "mention" && m.kind !== "dm")
    return {
      title: m.channel ? `${who}，#${m.channel}` : who,
      body: said(showText ? preview(text) : "在訊息裡提到你"),
      url,
      tag,
      chat,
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
      call: { id: call.id, channelId: m.channelId },
    }
  return {
    title: who,
    body: said(showText ? preview(text) : "傳了訊息給你"),
    url,
    tag,
    chat,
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
    const [targets, apps, settings] = await Promise.all([
      db
        .select()
        .from(pushSubscriptions)
        .where(inArray(pushSubscriptions.userId, userIds)),
      apnsConfigured()
        ? db
            .select()
            .from(apnsDevices)
            .where(inArray(apnsDevices.userId, userIds))
        : [],
      db
        .select({
          id: inboxSettings.userId,
          preview: inboxSettings.pushPreview,
        })
        .from(inboxSettings)
        .where(inArray(inboxSettings.userId, userIds)),
    ])
    const showText = new Set(settings.filter((s) => s.preview).map((s) => s.id))
    const signedIn = await phonesSignedIn(apps)
    for (const item of taken) {
      const mine = targets.filter((t) => t.userId === item.userId)
      const phones = apps.filter(
        (t) => t.userId === item.userId && signedIn.has(t.id)
      )
      if (!mine.length && !phones.length) continue
      const composed = await compose(item, showText.has(item.userId))
      if (!composed) continue
      // The icon's number as of this push, the header's count.
      const unread = await runAction(
        getUnread,
        { userId: item.userId, via: "web" },
        {}
      ).catch(() => null)
      const { call, chat, ...shown } = composed
      const payload = { ...shown, badge: unread?.count }
      for (const phone of phones) await pushToApp(phone, payload, call, chat)
      for (const target of pushConfigured() ? mine : []) {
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

/** Sends the badge pushes that are due: each member's phones get their
 * unread count as the icon's number, with no alert or sound. Returns the
 * milliseconds until the next one is due, or null when none waits. */
export async function sendBadges(): Promise<number | null> {
  for (;;) {
    const taken = await db.transaction(async (tx) => {
      const rows = await tx.execute<{ user_id: string }>(sql`
        select user_id from ${apnsBadgeQueue} where due_at <= now()
        order by due_at limit 50 for update skip locked`)
      if (!rows.rows.length) return []
      return tx
        .delete(apnsBadgeQueue)
        .where(
          inArray(
            apnsBadgeQueue.userId,
            rows.rows.map((r) => r.user_id)
          )
        )
        .returning({ userId: apnsBadgeQueue.userId })
    })
    if (!taken.length) break
    if (!apnsConfigured()) continue
    const userIds = taken.map((t) => t.userId)
    const apps = await db
      .select()
      .from(apnsDevices)
      .where(inArray(apnsDevices.userId, userIds))
    const signedIn = await phonesSignedIn(apps)
    for (const userId of userIds) {
      const phones = apps.filter(
        (p) => p.userId === userId && signedIn.has(p.id)
      )
      if (!phones.length) continue
      // One member's failure does not cost the others their push.
      try {
        const unread = await runAction(getUnread, { userId, via: "web" }, {})
        for (const phone of phones) await badgeToApp(phone, unread.count)
      } catch (error) {
        emitErrorLog(error, { "push.sender": "badge" })
      }
    }
  }
  const [next] = await db
    .select({
      ms: sql<number>`greatest(0, extract(epoch from min(${apnsBadgeQueue.dueAt}) - now()) * 1000)`,
    })
    .from(apnsBadgeQueue)
  return next?.ms == null ? null : Math.ceil(Number(next.ms))
}

/** The payload of a badge-only push: the icon's number, nothing shown. */
export const badgePayload = (count: number) => ({ aps: { badge: count } })

async function badgeToApp(
  phone: typeof apnsDevices.$inferSelect,
  count: number
) {
  const result = await sendApns({
    token: phone.token,
    server: phone.server as "sandbox" | "production",
    // Apple files a push that only sets the badge under alert, and asks
    // for priority 5 when it needs no action.
    type: "alert",
    priority: 5,
    payload: badgePayload(count),
  })
  if (result === "sent")
    await db
      .update(apnsDevices)
      .set({ lastSuccessAt: sql`now()` })
      .where(eq(apnsDevices.id, phone.id))
  else if (result === "gone")
    await db.delete(apnsDevices).where(eq(apnsDevices.id, phone.id))
  else
    emitErrorLog(new Error(`apns failed: ${result.failed}`), {
      "push.device": phone.id,
      "push.type": "badge",
    })
}

/** The phones whose sign-in still holds. A phone whose Keycloak session is
 * gone (revoked, or ended where the app could not tell the portal) is
 * dropped here, before anything is sent to it. No answer from Keycloak is
 * no reason to drop one: it stays and gets the push. */
export async function phonesSignedIn(
  phones: (typeof apnsDevices.$inferSelect)[]
) {
  const kept = new Set(phones.filter((p) => !p.sessionId).map((p) => p.id))
  const checked = phones.filter((p) => p.sessionId)
  if (!checked.length) return kept
  const subs = await db
    .select({ userId: account.userId, sub: account.accountId })
    .from(account)
    .where(
      and(
        eq(account.providerId, "keycloak"),
        inArray(account.userId, [...new Set(checked.map((p) => p.userId))])
      )
    )
  const live = new Map(
    await Promise.all(
      subs.map(async (s) => [s.userId, await appSessionIds(s.sub)] as const)
    )
  )
  const ended: string[] = []
  for (const phone of checked) {
    const sessions = live.get(phone.userId)
    if (sessions && !sessions.has(phone.sessionId!)) ended.push(phone.id)
    else kept.add(phone.id)
  }
  if (ended.length)
    await db.delete(apnsDevices).where(inArray(apnsDevices.id, ended))
  return kept
}

/** The payload of a notification to the app. A chat message also carries
 * its category, mutable-content (the app's Notification Service Extension
 * adds the sender's picture) and which message it is (issue 816). */
export function appAlertPayload(payload: PushPayload, chat?: ChatPushInfo) {
  return {
    aps: {
      alert: { title: payload.title, body: payload.body },
      sound: "default",
      "thread-id": payload.tag,
      ...(payload.badge === undefined ? {} : { badge: payload.badge }),
      ...(chat ? { category: CHAT_CATEGORY, "mutable-content": 1 } : {}),
    },
    url: payload.url,
    ...(chat ? { chat } : {}),
  }
}

/** One push to an install of the iOS app: an incoming call through PushKit
 * when the app has a VoIP token (it rings like a phone call), anything else
 * as a notification. */
async function pushToApp(
  phone: typeof apnsDevices.$inferSelect,
  payload: PushPayload,
  call: { id: string; channelId: string } | undefined,
  chat: ChatPushInfo | undefined
) {
  const voip = !!(call && phone.voipToken)
  const result = await sendApns(
    voip
      ? {
          token: phone.voipToken!,
          server: phone.server as "sandbox" | "production",
          type: "voip",
          payload: {
            call_id: call!.id,
            channel_id: call!.channelId,
            from: payload.title,
          },
        }
      : {
          token: phone.token,
          server: phone.server as "sandbox" | "production",
          type: "alert",
          collapseId: payload.tag,
          payload: appAlertPayload(payload, chat),
        }
  )
  if (result === "sent")
    await db
      .update(apnsDevices)
      .set({ lastSuccessAt: sql`now()` })
      .where(eq(apnsDevices.id, phone.id))
  else if (result === "gone")
    await (voip
      ? db
          .update(apnsDevices)
          .set({ voipToken: null })
          .where(eq(apnsDevices.id, phone.id))
      : db.delete(apnsDevices).where(eq(apnsDevices.id, phone.id)))
  else
    emitErrorLog(new Error(`apns failed: ${result.failed}`), {
      "push.device": phone.id,
      "push.type": voip ? "voip" : "alert",
    })
}

/** Sends after every change that may have queued a push, and once a
 * minute in case a notice was missed. Off while push has no key. */
export async function startPushSender() {
  if (!pushConfigured() && !apnsConfigured()) return
  let running = false
  let again = false
  let badgeTimer: ReturnType<typeof setTimeout> | null = null
  const run = async () => {
    if (running) return void (again = true)
    running = true
    try {
      do {
        again = false
        await sendQueued()
        const wait = await sendBadges()
        // A badge waits out its delay: come back when the first is due.
        if (wait !== null && !badgeTimer) {
          badgeTimer = setTimeout(() => {
            badgeTimer = null
            void run()
          }, wait + 100)
          badgeTimer.unref()
        }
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
