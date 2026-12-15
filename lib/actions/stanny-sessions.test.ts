import { afterAll, beforeAll, beforeEach, expect, mock, test } from "bun:test"
import { randomBytes, randomUUID } from "node:crypto"

// Runs against a real, migrated Postgres named by STANNY_TEST_DATABASE_URL
// and is skipped without one. Keycloak and LiveKit are stubbed.
//
// Opening a second Stanny room must keep the first credential until the new
// room has started (issue 398), and a late finisher must never end a newer
// session.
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
  // isLabMemberNow asks Keycloak for the member by sub.
  findKeycloakUser: async (sub: string) =>
    sub === SUB ? { id: SUB, username: USERNAME, enabled: true } : null,
}))
let fail = false
// Each dispatch waits on this first, so a test can hold one open.
let gate: () => Promise<void> = async () => {}
const livekit = await import("@/lib/livekit")
mock.module("@/lib/livekit", () => ({
  ...livekit,
  livekitConfigured: () => true,
  openStannyRoom: async () => {
    await gate()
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

beforeEach(async () => {
  fail = false
  gate = async () => {}
  if (url)
    await db.execute(sql`delete from stanny_sessions where user_id = ${userId}`)
})

const live = async () =>
  (
    await db.execute(sql`
      select id from stanny_sessions
      where user_id = ${userId} and revoked_at is null
      order by created_at`)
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
  await open()
  const [old] = await live()
  await open()
  const now = await live()
  expect(now).toHaveLength(1)
  expect(now[0].id).not.toBe(old.id)
})

test.skipIf(!url)(
  "an older opening that finishes late keeps the newer session",
  async () => {
    // A's dispatch is held; B opens and finishes; then A finishes.
    let release = () => {}
    const held = new Promise<void>((resolve) => (release = resolve))
    gate = () => held
    const a = open()
    // Wait until A's row is committed, so B is the newer one.
    while ((await live()).length === 0) await Bun.sleep(5)
    const [rowA] = await live()
    gate = async () => {}
    await open()
    const afterB = await live()
    expect(afterB).toHaveLength(1)
    expect(afterB[0].id).not.toBe(rowA.id)
    release()
    await a
    expect(await live()).toEqual(afterB)
  }
)

test.skipIf(!url)(
  "a voice start neither counts nor ends a dm session",
  async () => {
    // Issue 596: the text Stanny in the member's dm holds its own session.
    const rows = (
      await db.execute(sql`
      insert into stanny_sessions (user_id, token_hash, room, surface, expires_at)
      select ${userId}, md5(random()::text || g), 'dm', 'dm', now() + interval '1 hour'
      from generate_series(1, ${stanny.START_LIMIT}) g
      returning id`)
    ).rows as { id: string }[]
    await open()
    const dm = (
      await db.execute(sql`
      select count(*)::int n from stanny_sessions
      where user_id = ${userId} and surface = 'dm' and revoked_at is null`)
    ).rows as { n: number }[]
    expect(dm[0].n).toBe(rows.length)
  }
)
