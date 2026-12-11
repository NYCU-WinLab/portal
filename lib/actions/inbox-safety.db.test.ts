import { afterAll, beforeAll, expect, mock, test } from "bun:test"
import { randomBytes } from "node:crypto"

// Inbox safety against a real, migrated Postgres named by
// INBOX_TEST_DATABASE_URL; skipped without one. Keycloak is stubbed.
const url = process.env.INBOX_TEST_DATABASE_URL
if (url) process.env.DATABASE_URL = url

const TAG = `sftest${randomBytes(3).toString("hex")}`
const u = (key: string) => `${TAG}-${key}`
const KEYS = ["alice", "bob", ...Array.from({ length: 11 }, (_, i) => `p${i}`)]

if (url) {
  const keycloak = await import("@/lib/keycloak")
  mock.module("@/lib/keycloak", () => ({
    ...keycloak,
    realmAccounts: async () => [],
    systemAccountIds: async () => new Set<string>(),
    projectGroups: async () => [],
  }))
  const auth = await import("@/lib/auth/member")
  mock.module("@/lib/auth/member", () => ({
    ...auth,
    isLabMember: async () => true,
  }))
}

const { db } = await import("@/lib/db")
const { inArray } = await import("drizzle-orm")
const schema = await import("@/lib/db/schema")
const { Refusal, runAction } = await import("@/lib/actions/define")
const ib = await import("@/lib/actions/inbox")
const sf = await import("@/lib/actions/inbox-safety")
const ev = await import("@/lib/actions/inbox-events")

type Actor = {
  userId: string
  via: "web" | "mcp" | "api"
  client?: string
}
const web: Record<string, Actor> = {}
const agent = (key: string): Actor => ({
  userId: web[key].userId,
  via: "mcp",
  client: "test-agent",
})
const run = <O>(action: unknown, actor: Actor, input: unknown) =>
  runAction(action as never, actor, input) as Promise<O>
async function refused(promise: Promise<unknown>, text?: string) {
  const error = await promise.then(
    () => null,
    (e: unknown) => e
  )
  expect(error).toBeInstanceOf(Refusal)
  if (text) expect(String(error)).toContain(text)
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

type Sent = {
  thread_id: string | null
  held: boolean
  pending_id: string | null
  duplicate: boolean
}

test.skipIf(!url)("a repeated client_ref returns the first post", async () => {
  const a = agent("p9")
  const first = await run<Sent>(ib.sendMessage, a, {
    to: [u("p10")],
    subject: "s",
    body: "b",
    client_ref: "run-1",
  })
  const again = await run<Sent>(ib.sendMessage, a, {
    to: [u("p10")],
    subject: "s",
    body: "b",
    client_ref: "run-1",
  })
  expect(again).toMatchObject({ thread_id: first.thread_id, duplicate: true })
  const { threads } = await run<{ threads: unknown[] }>(
    ib.listMyInbox,
    web.p10,
    {}
  )
  expect(threads).toHaveLength(1)
  const r1 = await run<{ post_id: string }>(ib.replyInbox, a, {
    thread_id: first.thread_id,
    body: "r",
    client_ref: "run-2",
  })
  const r2 = await run<{ post_id: string; duplicate: boolean }>(
    ib.replyInbox,
    a,
    {
      thread_id: first.thread_id,
      body: "r",
      client_ref: "run-2",
    }
  )
  expect(r2).toMatchObject({ post_id: r1.post_id, duplicate: true })
})

test.skipIf(!url)(
  "an agent's hourly limits refuse; the member on the web is not limited",
  async () => {
    const a = agent("alice")
    for (let i = 0; i < sf.HOURLY_PEOPLE; i++)
      await run(ib.sendMessage, a, {
        to: [u(`p${i}`)],
        subject: "hi",
        body: "b",
      })
    await refused(
      run(ib.sendMessage, a, { to: [u("p10")], subject: "hi", body: "b" }),
      "最多寄給"
    )
    // 10 posts so far; a thread to someone already reached adds posts only.
    const { thread_id } = await run<Sent>(ib.sendMessage, a, {
      to: [u("p0")],
      subject: "more",
      body: "b",
    })
    for (let i = 0; i < sf.HOURLY_POSTS - sf.HOURLY_PEOPLE - 1; i++)
      await run(ib.replyInbox, a, { thread_id, body: `r${i}` })
    await refused(
      run(ib.replyInbox, a, { thread_id, body: "one too many" }),
      "最多寫"
    )
    await run(ib.replyInbox, web.alice, { thread_id, body: "by hand" })
  }
)

test.skipIf(!url)(
  "a blocked sender is refused, and their replies stay quiet",
  async () => {
    const { bob } = web
    const shared = await run<Sent>(ib.sendMessage, web.p1, {
      to: [u("bob")],
      subject: "shared",
      body: "b",
    })
    await run(sf.blockInboxSender, bob, { member: u("p1") })
    await refused(
      run(ib.sendMessage, web.p1, { to: [u("bob")], subject: "x", body: "y" }),
      "不收你的訊息"
    )
    const before = await ev.latestEventId(bob.userId)
    await run(ib.markInboxRead, bob, { thread_id: shared.thread_id })
    await run(ib.replyInbox, web.p1, {
      thread_id: shared.thread_id,
      body: "still here",
    })
    expect(await ev.eventsAfter(bob.userId, before)).toEqual([])
    const { threads } = await run<{
      threads: { id: string; unread: boolean }[]
    }>(ib.listMyInbox, bob, {})
    expect(threads.find((t) => t.id === shared.thread_id)?.unread).toBe(false)
    await run(sf.unblockInboxSender, bob, { member: u("p1") })
    await run(ib.sendMessage, web.p1, {
      to: [u("bob")],
      subject: "x",
      body: "y",
    })
  }
)

test.skipIf(!url)(
  "with hold on, an agent's post reaches nobody until the member lets it go",
  async () => {
    const me = web.p2
    const a = agent("p2")
    await run(sf.setInboxSettings, a, { hold_agent_sends: true })
    await refused(
      run(sf.setInboxSettings, a, { hold_agent_sends: false }),
      "網頁"
    )
    const before = await ev.latestEventId(web.p3.userId)
    const sent = await run<Sent>(ib.sendMessage, a, {
      to: [u("p3")],
      subject: "held",
      body: "wait",
      client_ref: "hold-1",
    })
    expect(sent).toMatchObject({ held: true, thread_id: null })
    const again = await run<Sent>(ib.sendMessage, a, {
      to: [u("p3")],
      subject: "held",
      body: "wait",
      client_ref: "hold-1",
    })
    expect(again).toMatchObject({
      pending_id: sent.pending_id,
      duplicate: true,
    })
    const { threads } = await run<{ threads: { subject: string }[] }>(
      ib.listMyInbox,
      web.p3,
      {}
    )
    expect(threads.some((t) => t.subject === "held")).toBe(false)
    expect(await ev.eventsAfter(web.p3.userId, before)).toEqual([])
    // The agent cannot let it go.
    await refused(
      run(sf.releaseInboxSend, a, {
        pending_id: sent.pending_id,
        approve: true,
      })
    )
    const settings = await run<{ held: { id: string; client: string }[] }>(
      sf.getInboxSettings,
      me,
      {}
    )
    expect(settings.held).toEqual([
      expect.objectContaining({ id: sent.pending_id, client: "test-agent" }),
    ])
    await run(sf.releaseInboxSend, me, {
      pending_id: sent.pending_id,
      approve: true,
    })
    const after = await ev.eventsAfter(web.p3.userId, before)
    expect(after).toEqual([
      expect.objectContaining({
        type: "inbox.post.created",
        subject: "held",
        agent: true,
        client: "test-agent",
      }),
    ])
    // Released: the same ref now returns the post, not a new hold.
    const third = await run<Sent>(ib.sendMessage, a, {
      to: [u("p3")],
      subject: "held",
      body: "wait",
      client_ref: "hold-1",
    })
    expect(third).toMatchObject({
      held: false,
      duplicate: true,
      thread_id: after[0].thread_id,
    })
    // Dropping one sends nothing.
    const dropped = await run<Sent>(ib.sendMessage, a, {
      to: [u("p3")],
      subject: "dropped",
      body: "x",
    })
    await run(sf.releaseInboxSend, me, {
      pending_id: dropped.pending_id,
      approve: false,
    })
    expect(await ev.eventsAfter(web.p3.userId, after[0].id)).toEqual([])
    // The member on the web is never held.
    const own = await run<Sent>(ib.sendMessage, me, {
      to: [u("p3")],
      subject: "me",
      body: "x",
    })
    expect(own.held).toBe(false)
  }
)
