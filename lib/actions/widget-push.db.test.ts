import { afterAll, beforeAll, beforeEach, expect, mock, test } from "bun:test"
import { randomBytes } from "node:crypto"

// Widget pushes (issue 827) against a real, migrated Postgres named by
// INBOX_TEST_DATABASE_URL; skipped without one. Keycloak and Apple are
// stubbed: sent pushes land in `pushes`, and `answer` is what Apple says.
const url = process.env.INBOX_TEST_DATABASE_URL
if (url) process.env.DATABASE_URL = url

const TAG = `wptest${randomBytes(3).toString("hex")}`
const u = (key: string) => `${TAG}-${key}`
const KEYS = ["alice", "bob"]

type Answer = "sent" | "gone" | { failed: string }
let answer: Answer = "sent"
const pushes: { token: string; type: string; payload: unknown }[] = []
const appSessions = new Map<string, Set<string>>()

if (url) {
  const keycloak = await import("@/lib/keycloak")
  mock.module("@/lib/keycloak", () => ({
    ...keycloak,
    realmAccounts: async () => [],
    systemAccountIds: async () => new Set<string>(),
    projectGroups: async () => [],
    labDirectory: async () => new Map(),
    appSessionIds: async (sub: string) => appSessions.get(sub) ?? null,
  }))
  mock.module("@/lib/apns", () => ({
    apnsConfigured: () => true,
    sendApns: async (push: (typeof pushes)[number]) => {
      pushes.push(push)
      return push.type === "widgets" ? answer : "sent"
    },
  }))
  const auth = await import("@/lib/auth/member")
  mock.module("@/lib/auth/member", () => ({
    ...auth,
    isLabMember: async () => true,
    isLabMemberNow: async () => true,
  }))
}

const { db } = await import("@/lib/db")
const { eq, inArray } = await import("drizzle-orm")
const schema = await import("@/lib/db/schema")
const { runAction } = await import("@/lib/actions/define")
const { changeSchedule } = await import("@/lib/actions/meetings-shared")
const { taipeiToday } = await import("@/lib/leave-dates")
const be = await import("@/lib/actions/bento")
const ch = await import("@/lib/actions/chat")
const pu = await import("@/lib/actions/push")
const wi = await import("@/lib/actions/widget-push")

type Actor = { userId: string; via: "web" | "app"; session?: string }
const web: Record<string, Actor> = {}
const run = <O>(action: unknown, actor: Actor, input: unknown) =>
  runAction(action as never, actor, input) as Promise<O>
const hex = (key: string) =>
  Buffer.from(`${TAG}${key}`).toString("hex").padStart(64, "0")
const phoneOf = (key: string, session = `${TAG}-${key}`): Actor => ({
  ...web[key]!,
  via: "app",
  session,
})
const addPhone = (key: string, actor = phoneOf(key), alert = hex(key)) =>
  run<{ id: string }>(pu.addAppDevice, actor, {
    token: alert,
    server: "sandbox",
    device: `iPhone ${key}`,
  })
const setToken = (actor: Actor, token: string | null) =>
  run<{ registered: boolean }>(wi.setWidgetToken, actor, { token })
const row = async (key: string) =>
  (
    await db
      .select()
      .from(schema.apnsDevices)
      .where(eq(schema.apnsDevices.token, hex(key)))
  )[0]
const mine = () => Object.values(web).map((p) => p.userId)
const waiting = () =>
  db
    .select()
    .from(schema.apnsWidgetQueue)
    .where(inArray(schema.apnsWidgetQueue.userId, mine()))
/** Marks as a change does, lets the wait pass, and returns the tokens of
 * this test's phones that got a widget push. */
async function settle() {
  await wi.queueWidgets()
  await db
    .update(schema.apnsWidgetQueue)
    .set({ dueAt: new Date(Date.now() - 1000) })
    .where(inArray(schema.apnsWidgetQueue.userId, mine()))
  pushes.length = 0
  await wi.sendWidgets()
  const own = KEYS.map((key) => hex(`${key}w`))
  return pushes
    .filter((p) => own.includes(p.token))
    .map((p) => p.token)
    .sort()
}
const ALICE = () => hex("alicew")
const BOB = () => hex("bobw")

beforeAll(async () => {
  if (!url) return
  for (const key of KEYS) {
    const [made] = await db
      .insert(schema.user)
      .values({
        name: `${TAG}${key}`,
        username: u(key),
        email: `${key}@${TAG}.test`,
        emailVerified: true,
      })
      .returning({ id: schema.user.id })
    web[key] = { userId: made!.id, via: "web" }
  }
})

beforeEach(async () => {
  if (!url) return
  answer = "sent"
  await db
    .delete(schema.apnsDevices)
    .where(inArray(schema.apnsDevices.userId, mine()))
  await db
    .delete(schema.apnsWidgetQueue)
    .where(inArray(schema.apnsWidgetQueue.userId, mine()))
  for (const key of KEYS) {
    await addPhone(key)
    await setToken(phoneOf(key), hex(`${key}w`))
  }
  // The first comparison has nothing to compare with, so it pushes.
  expect(await settle()).toEqual([ALICE(), BOB()].sort())
})

afterAll(async () => {
  if (!url) return
  await db.delete(schema.user).where(inArray(schema.user.id, mine()))
})

test.skipIf(!url)(
  "the token goes to the phone of the same sign-in, survives a re-registration and goes with the row",
  async () => {
    // Not from the website, and not before the phone is registered.
    await expect(setToken(web.alice!, hex("x"))).rejects.toThrow()
    const other = phoneOf("alice", `${TAG}-other`)
    await expect(setToken(other, hex("x"))).rejects.toThrow()
    expect(await setToken(other, null)).toEqual({ registered: false })

    // The app registers at every launch and knows nothing of the widgets.
    await addPhone("alice")
    expect((await row("alice"))!.widgetToken).toBe(ALICE())

    // The same install signed in as bob: the token moves to his row.
    await setToken(phoneOf("bob"), ALICE())
    expect((await row("alice"))!.widgetToken).toBeNull()
    expect((await row("bob"))!.widgetToken).toBe(ALICE())

    expect(await setToken(phoneOf("bob"), null)).toEqual({ registered: false })
    expect((await row("bob"))!.widgetToken).toBeNull()

    await setToken(phoneOf("alice"), ALICE())
    await run(pu.removePushDevice, web.alice!, { id: (await row("alice"))!.id })
    expect(await settle()).toEqual([])
  }
)

test.skipIf(!url)(
  "a phone whose alert token changed keeps the token on its newest row",
  async () => {
    await addPhone("alice", phoneOf("alice"), hex("alice2"))
    await setToken(phoneOf("alice"), ALICE())
    const [newest] = await db
      .select()
      .from(schema.apnsDevices)
      .where(eq(schema.apnsDevices.token, hex("alice2")))
    expect(newest!.widgetToken).toBe(ALICE())
    expect((await row("alice"))!.widgetToken).toBeNull()
  }
)

test.skipIf(!url)(
  "a new message and a read on the website push once each, without content",
  async () => {
    const dm = await run<{ channel_id: string }>(ch.openDm, web.alice!, {
      with: u("bob"),
    })
    for (const body of ["one", "two", "three"])
      await run(ch.sendChatMessage, web.alice!, {
        channel_id: dm.channel_id,
        body,
      })
    // Alice's own messages leave her count alone.
    expect(await settle()).toEqual([BOB()])
    expect(pushes.filter((p) => p.token === BOB())).toEqual([
      {
        token: BOB(),
        server: "sandbox",
        type: "widgets",
        priority: 5,
        payload: { aps: { "content-changed": true } },
      },
    ] as never)
    expect(await settle()).toEqual([])

    await run(ch.markChannelRead, web.bob!, { channel_id: dm.channel_id })
    expect(await settle()).toEqual([BOB()])
  }
)

test.skipIf(!url)(
  "a burst waits as one row, and the next push waits out the gap",
  async () => {
    const wait = async () =>
      (await waiting()).find((w) => w.userId === web.bob!.userId)!.dueAt
    // beforeEach just pushed: the next comparison comes after the gap.
    await wi.queueWidgets()
    const first = await wait()
    const { widgetPushedAt } = (await row("bob"))!
    expect(first.getTime()).toBe(widgetPushedAt!.getTime() + wi.WIDGET_GAP_MS)
    await wi.queueWidgets()
    await wi.queueWidgets()
    expect(await waiting()).toHaveLength(2)
    expect(await wait()).toEqual(first)
    pushes.length = 0
    expect(await wi.sendWidgets()).toBeGreaterThan(wi.WIDGET_DELAY_MS)
    expect(pushes).toEqual([])

    // After a quiet spell: soon.
    await db
      .delete(schema.apnsWidgetQueue)
      .where(inArray(schema.apnsWidgetQueue.userId, mine()))
    await db
      .update(schema.apnsDevices)
      .set({ widgetPushedAt: new Date(Date.now() - 2 * wi.WIDGET_GAP_MS) })
      .where(inArray(schema.apnsDevices.userId, mine()))
    await wi.queueWidgets()
    const soon = (await wait()).getTime() - Date.now()
    expect(soon).toBeLessThanOrEqual(wi.WIDGET_DELAY_MS + 1000)
  }
)

test.skipIf(!url)(
  "today's lunch pushes everyone when it opens or closes, and only the member whose lines changed",
  async () => {
    const [place] = await db
      .insert(schema.bentoRestaurants)
      .values({ name: `${TAG} 便當`, phone: "0" })
      .returning({ id: schema.bentoRestaurants.id })
    const [dish] = await db
      .insert(schema.bentoMenuItems)
      .values({ restaurantId: place!.id, name: "雞腿飯", price: 100 })
      .returning({ id: schema.bentoMenuItems.id })
    const open = async (date: string) =>
      (
        await db
          .insert(schema.bentoOrders)
          .values({ restaurantId: place!.id, date })
          .returning({ id: schema.bentoOrders.id })
      )[0]!.id
    try {
      // Another day's order is not on the widget.
      await open("2020-01-01")
      expect(await settle()).toEqual([])
      const orderId = await open(taipeiToday())
      expect(await settle()).toEqual([ALICE(), BOB()].sort())
      await run(be.addBentoOrderItem, web.alice!, {
        orderId,
        items: [{ menuItemId: dish!.id }],
      })
      expect(await settle()).toEqual([ALICE()])
      // Until when to order is on the widget too.
      await db
        .update(schema.bentoOrders)
        .set({ closesAt: new Date(Date.now() + 3600_000) })
        .where(eq(schema.bentoOrders.id, orderId))
      expect(await settle()).toEqual([ALICE(), BOB()].sort())
      await db
        .update(schema.bentoOrders)
        .set({ status: "closed" })
        .where(eq(schema.bentoOrders.id, orderId))
      expect(await settle()).toEqual([ALICE(), BOB()].sort())
    } finally {
      await db
        .delete(schema.bentoOrders)
        .where(eq(schema.bentoOrders.restaurantId, place!.id))
      await db
        .delete(schema.bentoRestaurants)
        .where(eq(schema.bentoRestaurants.id, place!.id))
    }
  }
)

test.skipIf(!url)(
  "the next lab meeting pushes everyone, a later one nobody",
  async () => {
    const add = (date: string) =>
      changeSchedule(web.alice!, "add_lab_meeting", async (tx) => {
        await tx
          .insert(schema.meetings)
          .values({ date, kind: "speaker", title: TAG })
      })
    const next = taipeiToday()
    const [taken] = await db
      .select({ id: schema.meetings.id })
      .from(schema.meetings)
      .where(eq(schema.meetings.date, next))
    if (taken) return
    try {
      await add(next)
      expect(await settle()).toEqual([ALICE(), BOB()].sort())
      await add("2099-01-05")
      expect(await settle()).toEqual([])
    } finally {
      await db.delete(schema.meetings).where(eq(schema.meetings.title, TAG))
    }
  }
)

test.skipIf(!url)(
  "a dead widget token is dropped and the phone still takes notifications",
  async () => {
    const dm = await run<{ channel_id: string }>(ch.openDm, web.alice!, {
      with: u("bob"),
    })
    const say = (body: string) =>
      run(ch.sendChatMessage, web.alice!, { channel_id: dm.channel_id, body })

    // A failure keeps the token and what it owes.
    answer = { failed: "HTTP 503" }
    await say("while Apple is down")
    expect(await settle()).toEqual([BOB()])
    expect((await row("bob"))!.widgetToken).toBe(BOB())
    answer = "gone"
    expect(await settle()).toEqual([BOB()])
    expect((await row("bob"))!.widgetToken).toBeNull()
    await say("after")
    expect(await settle()).toEqual([])

    await pu.sendQueued()
    expect(
      pushes.filter((p) => p.token === hex("bob") && p.type === "alert").length
    ).toBeGreaterThan(0)
  }
)

test.skipIf(!url)(
  "a phone whose sign-in ended gets no widget push and is dropped",
  async () => {
    const sub = `${TAG}-kc`
    await db.insert(schema.account).values({
      accountId: sub,
      providerId: "keycloak",
      userId: web.bob!.userId,
      updatedAt: new Date(),
    })
    appSessions.set(sub, new Set())
    await db
      .update(schema.apnsDevices)
      .set({ widgetState: null })
      .where(eq(schema.apnsDevices.token, hex("bob")))
    expect(await settle()).toEqual([])
    expect(await row("bob")).toBeUndefined()
  }
)
