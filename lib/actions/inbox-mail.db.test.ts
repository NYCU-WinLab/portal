import { afterAll, beforeAll, expect, mock, test } from "bun:test"
import { randomBytes } from "node:crypto"

// Inbox mail against a real, migrated Postgres named by
// INBOX_TEST_DATABASE_URL; skipped without one. Mail is only queued in
// mail_outbox (no sender runs here), to addresses under .test.
const url = process.env.INBOX_TEST_DATABASE_URL
if (url) process.env.DATABASE_URL = url

const TAG = `mltest${randomBytes(3).toString("hex")}`
const u = (key: string) => `${TAG}-${key}`
const email = (key: string) => `${key}@${TAG}.test`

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
}

const { db } = await import("@/lib/db")
const { and, eq, inArray, sql } = await import("drizzle-orm")
const schema = await import("@/lib/db/schema")
const { runAction } = await import("@/lib/actions/define")
const ib = await import("@/lib/actions/inbox")
const sf = await import("@/lib/actions/inbox-safety")
const ml = await import("@/lib/actions/inbox-mail")

type Actor = { userId: string; via: "web" | "mcp" }
const web: Record<string, Actor> = {}
const run = <O>(action: unknown, actor: Actor, input: unknown) =>
  runAction(action as never, actor, input) as Promise<O>

const mails = async (key: string, kind?: string) =>
  db
    .select({
      kind: schema.mailOutbox.kind,
      subject: schema.mailOutbox.subject,
    })
    .from(schema.mailOutbox)
    .where(
      and(
        sql`array_to_string(${schema.mailOutbox.to}, ',') like ${`%${email(key)}%`}`,
        kind ? eq(schema.mailOutbox.kind, kind) : undefined
      )
    )

beforeAll(async () => {
  if (!url) return
  for (const key of ["alice", "bob", "carol"]) {
    const [row] = await db
      .insert(schema.user)
      .values({
        name: `${TAG}${key}`,
        username: u(key),
        email: email(key),
        emailVerified: true,
      })
      .returning({ id: schema.user.id })
    web[key] = { userId: row.id, via: "web" }
  }
})

afterAll(async () => {
  if (!url) return
  await db
    .delete(schema.mailOutbox)
    .where(
      sql`array_to_string(${schema.mailOutbox.to}, ',') like ${`%@${TAG}.test%`}`
    )
  await db.delete(schema.user).where(
    inArray(
      schema.user.id,
      Object.values(web).map((p) => p.userId)
    )
  )
})

test.skipIf(!url)(
  "defaults: a task mails at once, a message waits for the digest",
  async () => {
    await run(ib.createTask, web.alice, {
      to: [u("bob")],
      subject: "task one",
      body: "do it",
    })
    expect(await mails("bob", "inbox_item")).toEqual([
      { kind: "inbox_item", subject: "[收件匣] task one" },
    ])
    await run(ib.sendMessage, web.alice, {
      to: [u("bob")],
      subject: "msg one",
      body: "hi",
    })
    expect(await mails("bob", "inbox_item")).toHaveLength(1)
  }
)

test.skipIf(!url)("each member's setting decides", async () => {
  await run(sf.setInboxSettings, web.carol, {
    mail_messages: "immediate",
    mail_tasks: "off",
  })
  await run(ib.sendMessage, web.alice, {
    to: [u("carol")],
    subject: "to carol",
    body: "x",
  })
  await run(ib.createTask, web.alice, {
    to: [u("carol")],
    subject: "task carol",
    body: "x",
  })
  expect((await mails("carol")).map((m) => m.subject)).toEqual([
    "[收件匣] to carol",
  ])
  // The author never mails themselves.
  expect(await mails("alice")).toEqual([])
})

test.skipIf(!url)(
  "the digest goes out once a day with what is still unread",
  async () => {
    const taipeiHour = Number(
      new Date().toLocaleString("en-US", {
        timeZone: "Asia/Taipei",
        hour: "numeric",
        hour12: false,
      })
    )
    if (taipeiHour < 8) return // before 08:00 nothing is due; checked the rest of the day
    const ids = [web.bob.userId, web.carol.userId]
    expect(await ml.sendInboxDigests(ids)).toBe(1)
    const digest = await mails("bob", "inbox_digest")
    expect(digest).toEqual([
      { kind: "inbox_digest", subject: "[收件匣] 1 則沒讀" },
    ])
    // Carol has nothing daily; Bob already had today's.
    await run(ib.sendMessage, web.alice, {
      to: [u("bob")],
      subject: "msg two",
      body: "hi",
    })
    expect(await ml.sendInboxDigests(ids)).toBe(0)
    expect(await mails("bob", "inbox_digest")).toHaveLength(1)
  }
)
