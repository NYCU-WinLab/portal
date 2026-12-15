import { afterAll, beforeAll, expect, test } from "bun:test"
import { randomBytes } from "node:crypto"

// Runs the music settings actions against a real, migrated Postgres named by
// PLAYLIST_TEST_DATABASE_URL and is skipped without one. It makes its own
// members and removes them afterwards.
const url = process.env.PLAYLIST_TEST_DATABASE_URL
if (url) process.env.DATABASE_URL = url

const TAG = `mstest-${randomBytes(3).toString("hex")}`

const { db } = await import("@/lib/db")
const { eq, inArray } = await import("drizzle-orm")
const schema = await import("@/lib/db/schema")
const { runAction } = await import("@/lib/actions/define")
const ms = await import("@/lib/actions/music-settings")

type Actor = { userId: string; via: "web" }
let alice: Actor
let bob: Actor

async function member(name: string): Promise<Actor> {
  const [row] = await db
    .insert(schema.user)
    .values({ name, email: `${name}@${TAG}.test`, emailVerified: true })
    .returning({ id: schema.user.id })
  return { userId: row.id, via: "web" }
}

const get = (actor: Actor) =>
  runAction(ms.getMusicSettings as never, actor, {}) as Promise<{
    showEverywhere: boolean
  }>
const set = (actor: Actor, showEverywhere: boolean) =>
  runAction(ms.setMusicSettings as never, actor, { showEverywhere })

beforeAll(async () => {
  if (!url) return
  alice = await member(`${TAG}-alice`)
  bob = await member(`${TAG}-bob`)
})

afterAll(async () => {
  if (!url) return
  await db
    .delete(schema.user)
    .where(inArray(schema.user.id, [alice.userId, bob.userId]))
})

test.skipIf(!url)("default is off, set, read back, idempotent", async () => {
  expect(await get(alice)).toEqual({ showEverywhere: false })
  await set(alice, true)
  expect(await get(alice)).toEqual({ showEverywhere: true })
  await set(alice, true)
  expect(await get(alice)).toEqual({ showEverywhere: true })
  await set(alice, false)
  expect(await get(alice)).toEqual({ showEverywhere: false })
  const rows = await db
    .select()
    .from(schema.musicMemberSettings)
    .where(eq(schema.musicMemberSettings.userId, alice.userId))
  expect(rows).toHaveLength(1)
})

test.skipIf(!url)("one member cannot read or set another's", async () => {
  await set(alice, true)
  expect(await get(bob)).toEqual({ showEverywhere: false })
  await set(bob, false)
  expect(await get(alice)).toEqual({ showEverywhere: true })
  // The actions take no user id, so the input cannot name another member.
  await set({ ...bob, userId: bob.userId }, true)
  await set(alice, false)
  expect(await get(bob)).toEqual({ showEverywhere: true })
})
