import { afterAll, beforeAll, expect, mock, test } from "bun:test"
import { randomBytes, randomUUID } from "node:crypto"

// Opening the door (issue 32 in zyx1121/backlog) against a real, migrated
// Postgres named by DOOR_TEST_DATABASE_URL; skipped without one. The relay
// is a fake: pulses land in `pulses`, and the real door never moves.
const url = process.env.DOOR_TEST_DATABASE_URL
if (url) process.env.DATABASE_URL = url

const TAG = `drtest${randomBytes(3).toString("hex")}`
let pulses = 0
let relayDown = false

if (url) {
  mock.module("@/lib/door", () => ({
    doorConfigured: () => true,
    doorState: async () => ({}),
    pulseDoor: async () => {
      pulses++
      if (relayDown) throw new Error("relay down")
    },
  }))
  const display = await import("@/lib/display")
  mock.module("@/lib/display", () => ({ ...display, greet: async () => {} }))
}

const { db } = await import("@/lib/db")
const { eq, sql } = await import("drizzle-orm")
const schema = await import("@/lib/db/schema")
const { runAction } = await import("@/lib/actions/define")
const { openDoor } = await import("@/lib/actions/door")

let member = ""

beforeAll(async () => {
  if (!url) return
  const [row] = await db
    .insert(schema.user)
    .values({
      name: `${TAG}member`,
      username: `${TAG}-member`,
      email: `member@${TAG}.test`,
      emailVerified: true,
    })
    .returning({ id: schema.user.id })
  member = row.id
})

afterAll(async () => {
  if (!url) return
  await db.delete(schema.doorEvents).where(eq(schema.doorEvents.userId, member))
  await db.delete(schema.user).where(eq(schema.user.id, member))
})

class Rollback extends Error {}

// The next new source cannot be added to the list without the CHECK: every
// value the code may write is inserted, then rolled back.
test.skipIf(!url)("every door source passes the database CHECK", async () => {
  for (const source of schema.doorSources) {
    const card = source === "card"
    await db
      .transaction(async (tx) => {
        await tx.insert(schema.doorEvents).values({
          source,
          name: `${TAG}check`,
          sourceEventId: card ? `${TAG}-${source}` : null,
          cardId: card ? "0123456789" : null,
        })
        throw new Rollback()
      })
      .catch((error) => {
        if (!(error instanceof Rollback))
          throw new Error(`source ${source} refused: ${error}`, {
            cause: error,
          })
      })
  }
})

test.skipIf(!url)(
  "the CHECK still refuses a source not in the list",
  async () => {
    await expect(
      db
        .insert(schema.doorEvents)
        .values({ source: "fax", name: `${TAG}bad` })
        .then(() => "stored")
    ).rejects.toThrow()
  }
)

const latest = async () => {
  const [row] = await db
    .select()
    .from(schema.doorEvents)
    .where(eq(schema.doorEvents.userId, member))
    .orderBy(sql`${schema.doorEvents.at} desc`)
    .limit(1)
  return row
}

test.skipIf(!url)("an opening from the app is logged as app", async () => {
  pulses = 0
  relayDown = false
  expect(await runAction(openDoor, { userId: member, via: "app" }, {})).toEqual(
    { opened: true }
  )
  expect(pulses).toBe(1)
  const row = await latest()
  expect(row.source).toBe("app")
  expect(row.ok).toBe(true)
  expect(row.error).toBeNull()
  expect(row.latencyMs).not.toBeNull()
})

test.skipIf(!url)("a failed pulse is logged as failed", async () => {
  pulses = 0
  relayDown = true
  await expect(
    runAction(openDoor, { userId: member, via: "web" }, {})
  ).rejects.toThrow("門不一定有開")
  relayDown = false
  expect(pulses).toBe(1)
  const row = await latest()
  expect(row.source).toBe("web")
  expect(row.ok).toBe(false)
  expect(row.error).toBe("relay down")
})

// The row is written before the relay is pulsed: when it cannot be written
// (here a member that does not exist breaks the foreign key) the door is
// never pulsed, so no opening goes unlogged.
test.skipIf(!url)("no pulse when the attempt cannot be logged", async () => {
  pulses = 0
  await expect(
    runAction(openDoor, { userId: randomUUID(), via: "app" }, {})
  ).rejects.toThrow()
  expect(pulses).toBe(0)
})
