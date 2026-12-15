import { afterAll, beforeAll, expect, mock, test } from "bun:test"
import { randomBytes } from "node:crypto"

// Inbox events against a real, migrated Postgres named by
// INBOX_TEST_DATABASE_URL; skipped without one. Keycloak is stubbed (alice
// and bob share a project group) and so is delivery, which records what
// the webhook sender would post.
const url = process.env.INBOX_TEST_DATABASE_URL
if (url) process.env.DATABASE_URL = url
process.env.BETTER_AUTH_SECRET ??= "test-secret-test-secret-test-secret"

const TAG = `evtest${randomBytes(3).toString("hex")}`
const u = (key: string) => `${TAG}-${key}`
const posted: { url: string; id: number; body: string }[] = []
let failing = false

if (url) {
  const keycloak = await import("@/lib/keycloak")
  const member = (key: string) => ({ name: key, email: "", username: u(key) })
  mock.module("@/lib/keycloak", () => ({
    ...keycloak,
    realmAccounts: async () => [],
    systemAccountIds: async () => new Set<string>(),
    projectGroups: async () => [
      {
        name: "p1",
        members: [member("alice"), member("bob"), member("carol")],
      },
    ],
  }))
  const auth = await import("@/lib/auth/member")
  mock.module("@/lib/auth/member", () => ({
    ...auth,
    isLabMember: async () => true,
  }))
  const hook = await import("@/lib/inbox-webhook")
  mock.module("@/lib/inbox-webhook", () => ({
    ...hook,
    deliver: async (to: string, event: { id: number; body: string }) => {
      // Only this file's webhooks: the database may hold others.
      if (!to.includes(TAG)) return { ok: false, error: "not this test" }
      if (failing) return { ok: false, error: "HTTP 500" }
      posted.push({ url: to, id: event.id, body: event.body })
      return { ok: true }
    },
  }))
}

const { db } = await import("@/lib/db")
const { eq, inArray, sql } = await import("drizzle-orm")
const schema = await import("@/lib/db/schema")
const { runAction } = await import("@/lib/actions/define")
const ib = await import("@/lib/actions/inbox")
const ev = await import("@/lib/actions/inbox-events")

type Actor = { userId: string; via: "web" | "mcp"; client?: string }
const people: Record<string, Actor> = {}
const run = <O>(action: unknown, actor: Actor, input: unknown) =>
  runAction(action as never, actor, input) as Promise<O>

beforeAll(async () => {
  if (!url) return
  for (const key of ["alice", "bob", "carol"]) {
    const [row] = await db
      .insert(schema.user)
      .values({
        name: `${TAG}${key}`,
        username: u(key),
        email: `${key}@${TAG}.test`,
        emailVerified: true,
      })
      .returning({ id: schema.user.id })
    people[key] = { userId: row.id, via: "web" }
  }
})

afterAll(async () => {
  if (!url) return
  await db.delete(schema.user).where(
    inArray(
      schema.user.id,
      Object.values(people).map((p) => p.userId)
    )
  )
})

const types = async (key: string, after = 0) =>
  (await ev.eventsAfter(people[key].userId, after)).map((e) => e.type)

test.skipIf(!url)("each write tells the others, never the author", async () => {
  const { alice, bob } = people
  const { thread_id } = await run<{ thread_id: string }>(
    ib.sendMessage,
    { ...alice, via: "mcp", client: "claude-code" },
    { to: [u("bob")], subject: "hi", body: "x".repeat(300) }
  )
  const [first] = await ev.eventsAfter(bob.userId, 0)
  expect(first).toMatchObject({
    type: "inbox.post.created",
    thread_id,
    kind: "message",
    subject: "hi",
    from: { id: alice.userId },
    agent: true,
    client: "claude-code",
    note: ev.UNTRUSTED_NOTE,
  })
  expect(first.excerpt).toHaveLength(200)
  expect(await types("alice")).toEqual([])
  await run(ib.replyInbox, bob, { thread_id, body: "yo" })
  expect(await types("alice")).toEqual(["inbox.post.created"])
  expect(await types("bob")).toEqual(["inbox.post.created"])
})

test.skipIf(!url)(
  "a task: assigned, then updated, new assignee assigned",
  async () => {
    const { alice, bob } = people
    const { createChannel } = await import("@/lib/actions/chat")
    const room = await run<{ id: string }>(createChannel, alice, {
      kind: "private",
      name: `${TAG}-room`,
      members: [u("bob"), u("carol")],
    })
    const before = await ev.latestEventId(bob.userId)
    const { thread_id } = await run<{ thread_id: string }>(
      ib.createTask,
      alice,
      { to: [u("bob")], subject: "do", body: "it", channel_id: room.id }
    )
    expect(await types("bob", before)).toEqual(["inbox.task.assigned"])
    const aliceBefore = await ev.latestEventId(alice.userId)
    await run(ib.updateTask, bob, { thread_id, status: "doing" })
    expect(await types("alice", aliceBefore)).toEqual(["inbox.task.updated"])
    const carolBefore = await ev.latestEventId(people.carol.userId)
    await run(ib.updateTask, alice, {
      thread_id,
      assignees: [u("bob"), u("carol")],
    })
    expect(await types("carol", carolBefore)).toEqual(["inbox.task.assigned"])
    expect((await types("bob")).at(-1)).toBe("inbox.task.updated")
  }
)

test.skipIf(!url)(
  "the webhook posts what the stream reads, from when it was set",
  async () => {
    const { alice, bob } = people
    await run(ev.setInboxWebhook, bob, {
      url: `https://${TAG}.example.com/bob`,
    })
    await ev.sendWebhooks()
    expect(posted).toEqual([])
    await run(ib.sendMessage, alice, {
      to: [u("bob")],
      subject: "s",
      body: "b",
    })
    await run(ev.pingInboxEvents, bob, {})
    await ev.sendWebhooks()
    const stream = await ev.eventsAfter(bob.userId, posted[0]?.id - 1)
    expect(posted.map((p) => p.id)).toEqual(stream.map((e) => e.id))
    expect(posted.map((p) => JSON.parse(p.body))).toEqual(stream)
    expect(stream.map((e) => e.type)).toEqual([
      "inbox.post.created",
      "inbox.test",
    ])
    const { webhook } = await run<{
      webhook: { delivered_through: number; enabled: boolean }
    }>(ev.getInboxWebhook, bob, {})
    expect(webhook.delivered_through).toBe(stream.at(-1)!.id)
  }
)

test.skipIf(!url)(
  "failures back off, then disable; saving again re-enables",
  async () => {
    const { bob } = people
    failing = true
    for (let i = 0; i < ev.DISABLE_AFTER; i++) {
      await run(ev.pingInboxEvents, bob, {})
      await db
        .update(schema.inboxWebhooks)
        .set({ nextAttemptAt: sql`now() - interval '1 second'` })
        .where(eq(schema.inboxWebhooks.userId, bob.userId))
      await ev.sendWebhooks()
    }
    const { webhook } = await run<{
      webhook: { enabled: boolean; failures: number; last_error: string }
    }>(ev.getInboxWebhook, bob, {})
    expect(webhook).toMatchObject({
      enabled: false,
      failures: ev.DISABLE_AFTER,
      last_error: "HTTP 500",
    })
    expect(ev.backoffMs(1)).toBe(30_000)
    expect(ev.backoffMs(20)).toBe(6 * 3600_000)
    failing = false
    await run(ev.setInboxWebhook, bob, {
      url: `https://${TAG}.example.com/bob`,
    })
    const sent = posted.length
    await ev.sendWebhooks()
    // The missed events go out once it is on again.
    expect(posted.length - sent).toBe(ev.DISABLE_AFTER)
  }
)

test.skipIf(!url)("set_inbox_webhook refuses a private url", async () => {
  const error = await run(ev.setInboxWebhook, people.bob, {
    url: "https://10.0.0.5/hook",
  }).catch((e: unknown) => e)
  expect(String(error)).toContain("IP")
})
