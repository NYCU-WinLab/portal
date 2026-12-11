import { afterAll, beforeAll, expect, mock, test } from "bun:test"
import { randomBytes } from "node:crypto"

// Runs the inbox actions against a real, migrated Postgres named by
// INBOX_TEST_DATABASE_URL and is skipped without one. It makes its own
// members (tagged, removed afterwards); Keycloak is stubbed out, and every
// member it makes counts as a lab member.
//   INBOX_TEST_DATABASE_URL=… bun test lib/actions/inbox.db.test.ts
const url = process.env.INBOX_TEST_DATABASE_URL
if (url) process.env.DATABASE_URL = url

const TAG = `ibtest${randomBytes(3).toString("hex")}`
const gone = new Set<string>()

// Only when it runs: bun shares module mocks across test files.
if (url) {
  const keycloak = await import("@/lib/keycloak")
  mock.module("@/lib/keycloak", () => ({
    ...keycloak,
    realmAccounts: async () => [],
    systemAccountIds: async () => new Set<string>(),
  }))
  const member = await import("@/lib/auth/member")
  mock.module("@/lib/auth/member", () => ({
    ...member,
    isLabMember: async (id: string) => !gone.has(id),
  }))
}

const { db } = await import("@/lib/db")
const { inArray } = await import("drizzle-orm")
const schema = await import("@/lib/db/schema")
const { Refusal, runAction } = await import("@/lib/actions/define")
const ib = await import("@/lib/actions/inbox")

type Actor = {
  userId: string
  via: "web" | "mcp"
  client?: string
}
const people: Record<string, Actor> = {}

async function member(key: string) {
  const [row] = await db
    .insert(schema.user)
    .values({
      name: `${TAG}${key}`,
      username: `${TAG}-${key}`,
      email: `${key}@${TAG}.test`,
      emailVerified: true,
    })
    .returning({ id: schema.user.id })
  people[key] = { userId: row.id, via: "web" }
}

const run = <O>(action: unknown, actor: Actor, input: unknown) =>
  runAction(action as never, actor, input) as Promise<O>
const mcp = (a: Actor): Actor => ({ ...a, via: "mcp", client: "claude-code/9" })

type Inbox = {
  threads: {
    id: string
    unread: boolean
    last: { origin: string; client: string | null } | null
  }[]
}
const inbox = (a: Actor, input = {}) => run<Inbox>(ib.listMyInbox, a, input)

async function refused(promise: Promise<unknown>) {
  const error = await promise.then(
    () => null,
    (e: unknown) => e
  )
  expect(error).toBeInstanceOf(Refusal)
}

beforeAll(async () => {
  if (!url) return
  for (const key of ["alice", "bob", "carol", "dave"]) await member(key)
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

let web = ""
let agent = ""

test.skipIf(!url)("messages from the web and from an agent", async () => {
  const { alice, bob } = people
  ;({ thread_id: web } = await run<{ thread_id: string }>(
    ib.sendMessage,
    alice,
    { to: [`${TAG}-bob`], subject: "from the web", body: "hi" }
  ))
  ;({ thread_id: agent } = await run<{ thread_id: string }>(
    ib.sendMessage,
    mcp(alice),
    { to: [bob.userId], subject: "from an agent", body: "hello" }
  ))
  const { threads } = await inbox(bob)
  const byId = new Map(threads.map((t) => [t.id, t]))
  expect(byId.get(web)).toMatchObject({
    unread: true,
    last: { origin: "human", client: null },
  })
  expect(byId.get(agent)).toMatchObject({
    unread: true,
    last: { origin: "agent", client: "claude-code/9" },
  })
  // The sender sees the thread too, already read.
  const sent = await inbox(alice)
  expect(sent.threads.find((t) => t.id === web)?.unread).toBe(false)
})

test.skipIf(!url)("an agent reading leaves it unread", async () => {
  const { bob } = people
  await run(ib.getInboxThread, mcp(bob), { thread_id: web })
  expect((await inbox(bob)).threads.find((t) => t.id === web)?.unread).toBe(
    true
  )
  await run(ib.markInboxRead, bob, { thread_id: web })
  expect((await inbox(bob)).threads.find((t) => t.id === web)?.unread).toBe(
    false
  )
  const unread = await inbox(bob, { unread_only: true })
  expect(unread.threads.map((t) => t.id)).not.toContain(web)
})

test.skipIf(!url)("a reply makes it unread for the others", async () => {
  const { alice, bob } = people
  await run(ib.replyInbox, bob, { thread_id: web, body: "back" })
  expect((await inbox(alice)).threads.find((t) => t.id === web)?.unread).toBe(
    true
  )
  expect((await inbox(bob)).threads.find((t) => t.id === web)?.unread).toBe(
    false
  )
})

test.skipIf(!url)("someone outside the thread gets nothing", async () => {
  const { carol } = people
  await refused(run(ib.getInboxThread, carol, { thread_id: web }))
  await refused(run(ib.replyInbox, carol, { thread_id: web, body: "x" }))
  await refused(run(ib.markInboxRead, carol, { thread_id: web }))
  await refused(run(ib.archiveInboxItem, carol, { thread_id: web }))
  expect((await inbox(carol)).threads).toEqual([])
})

test.skipIf(!url)("archived threads come back on a new post", async () => {
  const { alice, bob } = people
  await run(ib.archiveInboxItem, bob, { thread_id: agent })
  expect((await inbox(bob)).threads.map((t) => t.id)).not.toContain(agent)
  expect(
    (await inbox(bob, { archived: true })).threads.map((t) => t.id)
  ).toContain(agent)
  await run(ib.replyInbox, alice, { thread_id: agent, body: "ping" })
  expect((await inbox(bob)).threads.map((t) => t.id)).toContain(agent)
})

test.skipIf(!url)("only lab members send and receive", async () => {
  const { alice, dave } = people
  gone.add(dave.userId)
  await refused(
    run(ib.sendMessage, alice, {
      to: [dave.userId],
      subject: "s",
      body: "b",
    })
  )
  await refused(
    run(ib.sendMessage, dave, { to: [alice.userId], subject: "s", body: "b" })
  )
  await refused(
    run(ib.sendMessage, alice, { to: [alice.userId], subject: "s", body: "b" })
  )
})
