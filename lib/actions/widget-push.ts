// WidgetKit pushes (issue 827): the iOS app's widgets show the unread count,
// today's lunch and the next lab meeting, and a push tells them to read
// those again. The push carries no content. Unread counts change in a dozen
// places, so nothing is queued where they are written: after any change the
// sender compares what each member's widgets show with what they showed at
// the last push, and pushes only a difference.
import { createHash } from "node:crypto"

import { and, asc, eq, inArray, isNotNull, sql } from "drizzle-orm"
import { z } from "zod"

import { onChange } from "@/lib/actions/changes"
import { getUnread } from "@/lib/actions/chat"
import { defineAction, Refusal } from "@/lib/actions/define"
import { nextMeeting } from "@/lib/actions/meetings-shared"
import { phonesSignedIn } from "@/lib/actions/push"
import { apnsConfigured, sendApns } from "@/lib/apns"
import { db } from "@/lib/db"
import { bentoOrderItems, bentoOrders, bentoRestaurants } from "@/lib/db/bento"
import { apnsDevices, apnsWidgetQueue } from "@/lib/db/push"
import { taipeiToday } from "@/lib/leave-dates"
import { emitErrorLog } from "@/lib/otel"

/** Waits this long after a change, so a burst is one push. */
export const WIDGET_DELAY_MS = 3_000

/** At least this long between two pushes to one member. iOS gives widgets a
 * daily budget it does not publish; 5 minutes is a guess that keeps a busy
 * channel from spending it. The first change after a quiet spell still goes
 * out after WIDGET_DELAY_MS. */
export const WIDGET_GAP_MS = 5 * 60_000

export const setWidgetToken = defineAction({
  name: "set_widget_token",
  title: "更新這支手機的小工具",
  description:
    "Saves the WidgetKit push token of the lab's iOS app on this phone (lowercase hex, from WidgetPushHandler), or clears it with null when no widget is left. The phone is the one the same sign-in registered with add_app_device, so call that first; a new sign-in or a removed device needs the token again. The app or its widget extension may call it, as often as it likes. The portal then sends a widget push, with no content, when the member's unread count, today's lunch or the next lab meeting changes.",
  kind: "mutation",
  idempotent: true,
  quiet: true,
  mcpExcludedBecause:
    "A widget token comes only from the app on the phone that shows the widgets.",
  input: z.object({
    token: z
      .string()
      .regex(/^[0-9a-f]{64,200}$/)
      .nullable(),
  }),
  run: async (actor, { token }) => {
    if (!apnsConfigured()) throw new Refusal("通知還沒開放")
    const session = actor.session
    if (!session) throw new Refusal("只有手機 app 能更新小工具")
    return db.transaction(async (tx) => {
      // A phone whose alert token changed has an older row until Apple
      // drops that token: the newest one is the phone.
      const [phone] = await tx
        .select({ id: apnsDevices.id, widgetToken: apnsDevices.widgetToken })
        .from(apnsDevices)
        .where(
          and(
            eq(apnsDevices.userId, actor.userId),
            eq(apnsDevices.sessionId, session)
          )
        )
        .orderBy(sql`${apnsDevices.createdAt} desc`)
        .limit(1)
        .for("update")
      if (!phone) {
        if (token) throw new Refusal("這支手機還沒開啟通知")
        return { registered: false }
      }
      if (phone.widgetToken === token) return { registered: token !== null }
      // The token moves with its install, whoever had it before.
      if (token)
        await tx
          .update(apnsDevices)
          .set({ widgetToken: null, widgetState: null })
          .where(eq(apnsDevices.widgetToken, token))
      await tx
        .update(apnsDevices)
        .set({ widgetToken: token, widgetState: null })
        .where(eq(apnsDevices.id, phone.id))
      return { registered: token !== null }
    })
  },
})

/** Marks every member with a widget token for a comparison: soon, or once
 * the gap since their last push is over. A row already waiting keeps its
 * time. */
export async function queueWidgets() {
  await db.execute(sql`
    insert into ${apnsWidgetQueue} (user_id, due_at)
    select ${apnsDevices.userId}, greatest(
      now() + ${WIDGET_DELAY_MS}::int * interval '1 millisecond',
      max(${apnsDevices.widgetPushedAt})
        + ${WIDGET_GAP_MS}::int * interval '1 millisecond')
    from ${apnsDevices}
    where ${apnsDevices.widgetToken} is not null
    group by ${apnsDevices.userId}
    on conflict do nothing`)
}

/** What each member's widgets show now, as a hash; a member whose unread
 * count cannot be read is left out. */
export async function widgetStates(userIds: string[]) {
  const today = taipeiToday()
  const [meeting, orders, lines] = await Promise.all([
    nextMeeting(),
    db
      .select({
        id: bentoOrders.id,
        status: bentoOrders.status,
        closesAt: bentoOrders.closesAt,
        restaurant: bentoRestaurants.name,
      })
      .from(bentoOrders)
      .innerJoin(
        bentoRestaurants,
        eq(bentoRestaurants.id, bentoOrders.restaurantId)
      )
      .where(eq(bentoOrders.date, today))
      .orderBy(asc(bentoOrders.createdAt), asc(bentoOrders.id)),
    db
      .select({
        userId: bentoOrderItems.userId,
        orderId: bentoOrderItems.orderId,
        name: bentoOrderItems.name,
        options: bentoOrderItems.options,
      })
      .from(bentoOrderItems)
      .innerJoin(bentoOrders, eq(bentoOrders.id, bentoOrderItems.orderId))
      .where(
        and(
          eq(bentoOrders.date, today),
          inArray(bentoOrderItems.userId, userIds)
        )
      )
      .orderBy(asc(bentoOrderItems.createdAt), asc(bentoOrderItems.id)),
  ])
  const shared = {
    orders,
    meeting: meeting && {
      date: meeting.date,
      startsAt: meeting.startsAt,
      location: meeting.location,
      kind: meeting.kind,
      presenter: meeting.presenter?.name ?? null,
      title: meeting.title,
    },
  }
  const states = new Map<string, string>()
  for (const userId of userIds) {
    // Not through runAction: a span per member after every change would
    // bury the others.
    // One member's failure does not cost the others their push; theirs is
    // compared again at the next minute.
    const unread = await getUnread
      .run({ userId, via: "app" }, {})
      .catch((error) => {
        emitErrorLog(error, { "push.sender": "widgets" })
        return null
      })
    if (!unread) continue
    const { count } = unread
    const mine = lines
      .filter((line) => line.userId === userId)
      .map(({ orderId, name, options }) => ({ orderId, name, options }))
    states.set(
      userId,
      createHash("sha256")
        .update(JSON.stringify({ count, mine, ...shared }))
        .digest("hex")
    )
  }
  return states
}

/** The payload of a widget push: read again, nothing of what changed. */
export const widgetPayload = { aps: { "content-changed": true } }

/** Compares the members that are due and pushes to the phones whose widgets
 * show something old. Returns the milliseconds until the next one is due,
 * or null when none waits. */
export async function sendWidgets(): Promise<number | null> {
  for (;;) {
    const taken = await db.transaction(async (tx) => {
      const rows = await tx.execute<{ user_id: string }>(sql`
        select user_id from ${apnsWidgetQueue} where due_at <= now()
        order by due_at limit 50 for update skip locked`)
      if (!rows.rows.length) return []
      return tx
        .delete(apnsWidgetQueue)
        .where(
          inArray(
            apnsWidgetQueue.userId,
            rows.rows.map((r) => r.user_id)
          )
        )
        .returning({ userId: apnsWidgetQueue.userId })
    })
    if (!taken.length) break
    const phones = await db
      .select()
      .from(apnsDevices)
      .where(
        and(
          inArray(
            apnsDevices.userId,
            taken.map((t) => t.userId)
          ),
          isNotNull(apnsDevices.widgetToken)
        )
      )
    if (!phones.length) continue
    const states = await widgetStates([...new Set(phones.map((p) => p.userId))])
    const old = phones.filter((p) => {
      const state = states.get(p.userId)
      return state !== undefined && state !== p.widgetState
    })
    // Keycloak is asked only about phones that get a push.
    const signedIn = await phonesSignedIn(old)
    for (const phone of old)
      if (signedIn.has(phone.id))
        await pushToWidgets(phone, states.get(phone.userId)!)
  }
  const [next] = await db
    .select({
      ms: sql<
        number | null
      >`greatest(0, extract(epoch from min(${apnsWidgetQueue.dueAt}) - now()) * 1000)`,
      any: sql<boolean>`count(*) > 0`,
    })
    .from(apnsWidgetQueue)
  return next?.any ? Math.ceil(Number(next.ms)) : null
}

async function pushToWidgets(
  phone: typeof apnsDevices.$inferSelect,
  state: string
) {
  const token = phone.widgetToken!
  const result = await sendApns({
    token,
    server: phone.server as "sandbox" | "production",
    type: "widgets",
    // Nothing the member is waiting for: the phone picks its time.
    priority: 5,
    payload: widgetPayload,
  })
  // The token may have changed meanwhile: that one has had no push.
  const row = and(
    eq(apnsDevices.id, phone.id),
    eq(apnsDevices.widgetToken, token)
  )
  if (result === "gone")
    // Only the widgets' token: the phone still takes notifications.
    await db
      .update(apnsDevices)
      .set({ widgetToken: null, widgetState: null })
      .where(row)
  else
    // A failed one keeps its old state, so it is tried again after the gap.
    await db
      .update(apnsDevices)
      .set({
        widgetPushedAt: sql`now()`,
        ...(result === "sent" ? { widgetState: state } : {}),
      })
      .where(row)
  if (typeof result === "object")
    emitErrorLog(new Error(`apns failed: ${result.failed}`), {
      "push.device": phone.id,
      "push.type": "widgets",
    })
}

/** Compares after every change, and once a minute for a missed notice and
 * for what the clock changes (today's lunch, the next meeting). Apart from
 * the push sender, so it never holds up a notification. */
export async function startWidgetSender() {
  if (!apnsConfigured()) return
  let running = false
  let again = false
  // Something changed since the members were last marked. The timer leaves
  // it alone: a comparison must not cause the next one.
  let changed = false
  let timer: ReturnType<typeof setTimeout> | null = null
  const run = async () => {
    if (running) return void (again = true)
    running = true
    try {
      do {
        again = false
        if (changed) {
          changed = false
          await queueWidgets()
        }
        const wait = await sendWidgets()
        if (timer) clearTimeout(timer)
        timer = null
        if (wait !== null) {
          timer = setTimeout(() => {
            timer = null
            void run()
          }, wait + 100)
          timer.unref()
        }
      } while (again)
    } catch (error) {
      emitErrorLog(error, { "push.sender": "widgets" })
    } finally {
      running = false
    }
  }
  const mark = () => {
    changed = true
    void run()
  }
  await onChange((action) => {
    if (!action.startsWith("progress:")) mark()
  }).catch(() => {})
  setInterval(mark, 60_000).unref()
  mark()
}
