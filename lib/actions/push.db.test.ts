import { afterAll, beforeAll, expect, mock, test } from "bun:test"
import { randomBytes } from "node:crypto"

// Web push (issue 518) against a real, migrated Postgres named by
// INBOX_TEST_DATABASE_URL; skipped without one. Keycloak and the push
// services are stubbed: sent pushes land in `sent`.
const url = process.env.INBOX_TEST_DATABASE_URL
if (url) process.env.DATABASE_URL = url

const TAG = `putest${randomBytes(3).toString("hex")}`
const u = (key: string) => `${TAG}-${key}`
const KEYS = ["alice", "bob", "carol"]

type Payload = { title: string; body: string; url: string; tag: string }
const sent: { endpoint: string; payload: Payload }[] = []
const sentApns: string[] = []
const apnsPushes: { token: string; type: string; payload: unknown }[] = []
// The Keycloak sessions of the app that still exist, by Keycloak id.
const appSessions = new Map<string, Set<string> | null>()

if (url) {
  const keycloak = await import("@/lib/keycloak")
  mock.module("@/lib/keycloak", () => ({
    ...keycloak,
    realmAccounts: async () => [],
    systemAccountIds: async () => new Set<string>(),
    projectGroups: async () => [],
    appSessionIds: async (sub: string) => appSessions.get(sub) ?? null,
  }))
  mock.module("@/lib/apns", () => ({
    apnsConfigured: () => true,
    sendApns: async (push: {
      token: string
      type: string
      payload: unknown
    }) => {
      sentApns.push(push.token)
      apnsPushes.push(push)
      return "sent"
    },
  }))
  const auth = await import("@/lib/auth/member")
  mock.module("@/lib/auth/member", () => ({
    ...auth,
    isLabMember: async () => true,
    isLabMemberNow: async () => true,
  }))
  const real = await import("@/lib/web-push")
  mock.module("@/lib/web-push", () => ({
    pushEndpointAllowed: real.pushEndpointAllowed,
    pushConfigured: () => true,
    pushPublicKey: () => "test-key",
    sendPush: async (target: { endpoint: string }, payload: Payload) => {
      sent.push({ endpoint: target.endpoint, payload })
      return target.endpoint.endsWith("-gone") ? "gone" : "sent"
    },
  }))
}

const { db } = await import("@/lib/db")
const { eq, inArray } = await import("drizzle-orm")
const schema = await import("@/lib/db/schema")
const { runAction } = await import("@/lib/actions/define")
const ch = await import("@/lib/actions/chat")
const sf = await import("@/lib/actions/inbox-safety")
const pu = await import("@/lib/actions/push")

type Actor = { userId: string; via: "web" | "mcp" }
const web: Record<string, Actor> = {}
const run = <O>(action: unknown, actor: Actor, input: unknown) =>
  runAction(action as never, actor, input) as Promise<O>
const endpoint = (key: string) =>
  `https://fcm.googleapis.com/fcm/send/${TAG}-${key}`
const addDevice = (key: string, at = endpoint(key)) =>
  run<{ id: string }>(pu.addPushDevice, web[key], {
    endpoint: at,
    p256dh: "p",
    auth: "a",
    device: `Chrome，${key}`,
  })
const send = (actor: Actor, channel_id: string, body: string) =>
  run<{ message_id: string }>(ch.sendChatMessage, actor, { channel_id, body })
/** Sends what is queued and returns what reached this test's devices. */
async function flush() {
  sent.length = 0
  await pu.sendQueued()
  return sent.filter((s) => s.endpoint.includes(TAG))
}

beforeAll(async () => {
  if (!url) return
  for (const key of KEYS) {
    const [row] = await db
      .insert(schema.user)
      .values({
        name: `${TAG}${key}`,
        username: u(key),
        email: `${key}@${TAG}.test`,
        emailVerified: true,
      })
      .returning({ id: schema.user.id })
    web[key] = { userId: row.id, via: "web" }
  }
  for (const key of KEYS) await addDevice(key)
  await pu.sendQueued()
})

afterAll(async () => {
  if (!url) return
  await db.delete(schema.user).where(
    inArray(
      schema.user.id,
      Object.values(web).map((p) => p.userId)
    )
  )
})

test.skipIf(!url)(
  "a dm reaches the other member, without its text by default",
  async () => {
    const dm = await run<{ channel_id: string }>(ch.openDm, web.alice, {
      with: u("bob"),
    })
    await send(web.alice, dm.channel_id, `hi @${u("bob")} secret`)
    const got = await flush()
    expect(got.map((g) => g.endpoint)).toEqual([endpoint("bob")])
    expect(got[0].payload).toMatchObject({
      title: `${TAG}alice`,
      body: "傳了訊息給你",
      url: `/chat/${dm.channel_id}`,
    })
    expect(JSON.stringify(got[0].payload)).not.toContain("secret")

    await run(sf.setInboxSettings, web.bob, { push_preview: true })
    await send(web.alice, dm.channel_id, "second")
    const shown = await flush()
    expect(shown.map((g) => g.payload.body)).toEqual(["second"])
  }
)

test.skipIf(!url)(
  "a channel pushes only @mentions, and not to a muted member",
  async () => {
    const c = await run<{ id: string }>(ch.createChannel, web.alice, {
      kind: "private",
      name: `${TAG} room`,
      members: [u("bob"), u("carol")],
    })
    await send(web.alice, c.id, "no mention")
    expect(await flush()).toEqual([])

    await send(web.alice, c.id, `@${u("bob")} @${u("carol")} look`)
    const got = await flush()
    expect(got.map((g) => g.endpoint).sort()).toEqual(
      [endpoint("bob"), endpoint("carol")].sort()
    )
    expect(got[0].payload.title).toContain(`#${TAG} room`)

    await run(ch.setChannelNotify, web.carol, {
      channel_id: c.id,
      notify: "none",
    })
    await send(web.alice, c.id, `@${u("carol")} again`)
    expect(await flush()).toEqual([])
  }
)

test.skipIf(!url)(
  "a message read before it is sent is not pushed",
  async () => {
    const dm = await run<{ channel_id: string }>(ch.openDm, web.carol, {
      with: u("alice"),
    })
    const m = await send(web.carol, dm.channel_id, "read already")
    await run(ch.markChannelRead, web.alice, { channel_id: dm.channel_id })
    expect(await flush()).toEqual([])
    expect(m.message_id).toBeTruthy()
  }
)

test.skipIf(!url)(
  "a browser belongs to the member who last subscribed it",
  async () => {
    const shared = endpoint("shared")
    await addDevice("bob", shared)
    await addDevice("carol", shared)
    type Devices = { devices: { id: string; endpoint?: string }[] }
    const bob = await run<Devices>(pu.listPushDevices, web.bob, {})
    const carol = await run<Devices>(pu.listPushDevices, web.carol, {})
    expect(bob.devices.some((d) => d.endpoint === shared)).toBe(false)
    const row = carol.devices.find((d) => d.endpoint === shared)!
    // Someone else's device cannot be removed.
    expect(
      await run<{ removed: number }>(pu.removePushDevice, web.bob, {
        id: row.id,
      })
    ).toEqual({ removed: 0 })
    expect(
      await run<{ removed: number }>(pu.removePushDevice, web.carol, {
        endpoint: shared,
      })
    ).toEqual({ removed: 1 })
  }
)

test.skipIf(!url)("a device the push service dropped is removed", async () => {
  const gone = endpoint("gone")
  await addDevice("alice", gone)
  const dm = await run<{ channel_id: string }>(ch.openDm, web.bob, {
    with: u("alice"),
  })
  await send(web.bob, dm.channel_id, "anyone there")
  const got = await flush()
  expect(got.map((g) => g.endpoint).sort()).toEqual(
    [endpoint("alice"), gone].sort()
  )
  const left = await db
    .select({ id: schema.pushSubscriptions.id })
    .from(schema.pushSubscriptions)
    .where(eq(schema.pushSubscriptions.endpoint, gone))
  expect(left).toEqual([])
})

test.skipIf(!url)("a push carries the header's unread count", async () => {
  const dm = await run<{ channel_id: string }>(ch.openDm, web.bob, {
    with: u("carol"),
  })
  await send(web.bob, dm.channel_id, "badge one")
  const got = await flush()
  const carol = got.find((g) => g.endpoint === endpoint("carol"))!
  const { count } = await run<{ count: number }>(ch.getUnread, web.carol, {})
  expect(count).toBeGreaterThan(0)
  expect((carol.payload as { badge?: number }).badge).toBe(count)
})

test.skipIf(!url)(
  "a direct-message call says it is a call and opens it, until it ended",
  async () => {
    await addDevice("bob")
    const { channel_id } = await run<{ channel_id: string }>(
      ch.openDm,
      web.alice,
      { with: u("bob") }
    )
    const values = {
      channelId: channel_id,
      room: `call_${TAG}`,
      startedBy: web.alice.userId,
    }
    const [call] = await db
      .insert(schema.chatCalls)
      .values(values)
      .returning({ id: schema.chatCalls.id })
    // Sent before the call's row names its message.
    await send(web.alice, channel_id, "x")
    expect((await flush()).map((s) => s.payload)).toEqual([
      expect.objectContaining({
        body: "來電",
        url: `/chat/${channel_id}?call=${call.id}`,
      }),
    ])
    await db
      .update(schema.chatCalls)
      .set({ endedAt: new Date() })
      .where(eq(schema.chatCalls.id, call.id))
    await send(web.alice, channel_id, "y")
    expect((await flush())[0].payload.body).not.toBe("來電")
  }
)

test.skipIf(!url)(
  "a phone whose app sign-in ended is dropped, not pushed",
  async () => {
    const sub = `${TAG}-kc`
    await db.insert(schema.account).values({
      accountId: sub,
      providerId: "keycloak",
      userId: web.carol.userId,
      updatedAt: new Date(),
    })
    const token = (n: number) => `${TAG.slice(6)}${n}`.padStart(64, "0")
    const phone = (n: number, session?: string) =>
      run<{ id: string }>(
        pu.addAppDevice,
        { ...web.carol, via: "app", session } as never,
        { token: token(n), server: "sandbox", device: `iPhone ${n}` }
      )
    const live = await phone(1, "live")
    const ended = await phone(2, "ended")
    const old = await phone(3)
    const { channel_id } = await run<{ channel_id: string }>(
      ch.openDm,
      web.alice,
      { with: u("carol") }
    )

    // Keycloak has no answer: every phone still gets it.
    sentApns.length = 0
    await send(web.alice, channel_id, "keycloak down")
    await flush()
    expect(sentApns.sort()).toEqual([token(1), token(2), token(3)].sort())

    appSessions.set(sub, new Set(["live"]))
    sentApns.length = 0
    await send(web.alice, channel_id, "after the revoke")
    await flush()
    expect(sentApns.sort()).toEqual([token(1), token(3)].sort())
    const left = await db
      .select({ id: schema.apnsDevices.id })
      .from(schema.apnsDevices)
      .where(eq(schema.apnsDevices.userId, web.carol.userId))
    expect(left.map((r) => r.id).sort()).toEqual([live.id, old.id].sort())
    expect(left.map((r) => r.id)).not.toContain(ended.id)
  }
)

test.skipIf(!url)(
  "reading on the website sends the phone one badge-only push with the new count",
  async () => {
    const token = `${TAG.slice(6)}b`.padStart(64, "0")
    await run(pu.addAppDevice, { ...web.bob, via: "app" } as never, {
      token,
      server: "sandbox",
      device: "iPhone bob",
    })
    const dm = await run<{ channel_id: string }>(ch.openDm, web.alice, {
      with: u("bob"),
    })
    await send(web.alice, dm.channel_id, "one")
    await send(web.alice, dm.channel_id, "two")
    apnsPushes.length = 0
    await flush()
    const alerts = apnsPushes.filter((p) => p.token === token)
    const before = await run<{ count: number }>(ch.getUnread, web.bob, {})
    expect(before.count).toBeGreaterThanOrEqual(2)
    expect(alerts.at(-1)!.payload).toMatchObject({
      aps: { badge: before.count },
    })

    // A burst of reads on the website queues one row, not yet due.
    const queued = () =>
      db
        .select()
        .from(schema.apnsBadgeQueue)
        .where(eq(schema.apnsBadgeQueue.userId, web.bob.userId))
    await run(ch.markChannelRead, web.bob, {
      channel_id: dm.channel_id,
      seq: 1,
    })
    await run(ch.markChannelRead, web.bob, { channel_id: dm.channel_id })
    expect(await queued()).toHaveLength(1)
    apnsPushes.length = 0
    const wait = await pu.sendBadges()
    expect(wait).toBeGreaterThan(0)
    expect(wait).toBeLessThanOrEqual(pu.BADGE_DELAY_MS)
    expect(apnsPushes.filter((p) => p.token === token)).toEqual([])

    // Once due: one push, the badge alone, at the count the header shows.
    await db
      .update(schema.apnsBadgeQueue)
      .set({ dueAt: new Date(Date.now() - 1000) })
      .where(eq(schema.apnsBadgeQueue.userId, web.bob.userId))
    await pu.sendBadges()
    const after = await run<{ count: number }>(ch.getUnread, web.bob, {})
    expect(after.count).toBeLessThan(before.count)
    const badges = apnsPushes.filter((p) => p.token === token)
    expect(badges).toEqual([
      {
        token,
        server: "sandbox",
        type: "alert",
        priority: 5,
        payload: { aps: { badge: after.count } },
      },
    ] as never)
    expect(await queued()).toHaveLength(0)

    // Muting a channel changes the count too.
    await run(ch.setChannelNotify, web.bob, {
      channel_id: dm.channel_id,
      notify: "none",
    })
    expect(await queued()).toHaveLength(1)
    await db
      .delete(schema.apnsBadgeQueue)
      .where(eq(schema.apnsBadgeQueue.userId, web.bob.userId))
  }
)

test.skipIf(!url)("a member with no phone queues no badge push", async () => {
  const dm = await run<{ channel_id: string }>(ch.openDm, web.bob, {
    with: u("alice"),
  })
  await send(web.bob, dm.channel_id, "hi alice")
  await run(ch.markChannelRead, web.alice, { channel_id: dm.channel_id })
  const rows = await db
    .select()
    .from(schema.apnsBadgeQueue)
    .where(eq(schema.apnsBadgeQueue.userId, web.alice.userId))
  expect(rows).toHaveLength(0)
})

test.skipIf(!url)(
  "a chat push to the app carries its category, mutable-content and the message; an announcement does not",
  async () => {
    const token = `${TAG.slice(6)}c`.padStart(64, "0")
    await run(pu.addAppDevice, { ...web.carol, via: "app" } as never, {
      token,
      server: "sandbox",
      device: "iPhone carol 816",
    })
    const [pic] = await db
      .insert(schema.memberAvatars)
      .values({
        userId: web.alice.userId,
        small: Buffer.from("s"),
        large: Buffer.from("l"),
      })
      .returning({ version: schema.memberAvatars.version })
    const mine = async () => {
      apnsPushes.length = 0
      await flush()
      return apnsPushes.filter((p) => p.token === token)
    }
    const alice = {
      id: web.alice.userId,
      kind: "member",
      display_name: `${TAG}alice`,
      avatar: pic.version,
    }

    // A direct message.
    const dm = await run<{ channel_id: string }>(ch.openDm, web.alice, {
      with: u("carol"),
    })
    const first = await send(web.alice, dm.channel_id, "for carol")
    const [got] = await mine()
    const [row] = await db
      .select({ seq: schema.chatMessages.seq })
      .from(schema.chatMessages)
      .where(eq(schema.chatMessages.id, first.message_id))
    expect(got.payload).toMatchObject({
      aps: {
        category: "chat-message",
        "mutable-content": 1,
        "thread-id": `chat:${dm.channel_id}`,
      },
      url: `/chat/${dm.channel_id}`,
      chat: {
        channel_id: dm.channel_id,
        seq: row.seq,
        thread_root_id: null,
        channel_kind: "dm",
        channel_name: null,
        author: alice,
      },
    })

    // A mention in a reply, in a channel.
    const name = `${TAG} 816`
    const room = await run<{ id: string }>(ch.createChannel, web.alice, {
      kind: "public",
      name,
      members: [u("carol")],
    })
    const root = await send(web.alice, room.id, "a thread")
    await mine()
    const reply = await run<{ message_id: string }>(
      ch.sendChatMessage,
      web.alice,
      {
        channel_id: room.id,
        body: `@${u("carol")} look`,
        thread_root_id: root.message_id,
      }
    )
    const [mention] = await mine()
    const [replyRow] = await db
      .select({ seq: schema.chatMessages.seq })
      .from(schema.chatMessages)
      .where(eq(schema.chatMessages.id, reply.message_id))
    expect(mention.payload).toMatchObject({
      aps: { category: "chat-message", "mutable-content": 1 },
      chat: {
        channel_id: room.id,
        seq: replyRow.seq,
        thread_root_id: root.message_id,
        channel_kind: "public",
        channel_name: name,
        author: alice,
      },
    })

    // An announcement: the alert as before, nothing of a chat.
    const [post] = await db
      .insert(schema.announcements)
      .values({ title: "公告 816", content: "x", authorId: web.alice.userId })
      .returning({ id: schema.announcements.id })
    await pu.queuePush(db, "announcement", post.id, [web.carol.userId])
    const [notice] = await mine()
    expect(notice.payload).toMatchObject({ url: "/bulletin" })
    const aps = (notice.payload as { aps: Record<string, unknown> }).aps
    expect(aps.category).toBeUndefined()
    expect(aps["mutable-content"]).toBeUndefined()
    expect(notice.payload).not.toHaveProperty("chat")

    await db
      .delete(schema.announcements)
      .where(eq(schema.announcements.id, post.id))
    await db
      .delete(schema.apnsDevices)
      .where(eq(schema.apnsDevices.token, token))
  }
)
