import { afterAll, beforeAll, expect, mock, test } from "bun:test"
import { randomBytes, randomUUID } from "node:crypto"

// Runs against a real, migrated Postgres named by STANNY_TEST_DATABASE_URL
// and is skipped without one. Keycloak and LiveKit are stubbed.
//
// Opening a second Stanny room must keep the first credential until the new
// room has started (issue 398).
const url = process.env.STANNY_TEST_DATABASE_URL
const SUB = randomUUID()
const USERNAME = `stanny${randomBytes(3).toString("hex")}`

if (url) process.env.DATABASE_URL = url
process.env.LIVEKIT_URL ??= "wss://livekit.test"
process.env.LIVEKIT_API_KEY ??= "key"
process.env.LIVEKIT_API_SECRET ??= "secret"
const keycloak = await import("@/lib/keycloak")
mock.module("@/lib/keycloak", () => ({
  ...keycloak,
  realmAccounts: async () => [{ id: SUB, username: USERNAME, attributes: {} }],
  labDirectory: async () => new Map([[SUB, { status: "student" }]]),
}))
let fail = false
const livekit = await import("@/lib/livekit")
mock.module("@/lib/livekit", () => ({
  ...livekit,
  livekitConfigured: () => true,
  openStannyRoom: async () => {
    if (fail) throw new Error("dispatch failed")
    return { url: "wss://livekit.test", token: "t" }
  },
}))

const { db } = await import("@/lib/db")
const { sql } = await import("drizzle-orm")
const stanny = await import("@/lib/actions/stanny")

let userId = ""

beforeAll(async () => {
  if (!url) return
  const [member] = (
    await db.execute(sql`
      insert into users (name, email, email_verified, username)
      values ('Stanny Test', ${`${USERNAME}@example.test`}, true, ${USERNAME})
      returning id`)
  ).rows as { id: string }[]
  userId = member.id
  await db.execute(sql`
    insert into accounts (account_id, provider_id, user_id, updated_at)
    values (${SUB}, 'keycloak', ${userId}, now())`)
})

afterAll(async () => {
  if (!url) return
  await db.execute(sql`delete from users where id = ${userId}`)
})

const live = async () =>
  (
    await db.execute(sql`
      select id from stanny_sessions
      where user_id = ${userId} and revoked_at is null`)
  ).rows as { id: string }[]

const open = () => stanny.startStannySession.run({ userId, via: "web" }, {})

test.skipIf(!url)(
  "a failing dispatch leaves the old session live",
  async () => {
    await open()
    const [old] = await live()
    fail = true
    await expect(open()).rejects.toThrow("dispatch failed")
    expect(await live()).toEqual([old])
  }
)

test.skipIf(!url)("a successful dispatch revokes the old session", async () => {
  const [old] = await live()
  fail = false
  await open()
  const now = await live()
  expect(now).toHaveLength(1)
  expect(now[0].id).not.toBe(old.id)
})
