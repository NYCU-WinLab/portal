import { afterAll, expect, test } from "bun:test"
import { randomBytes } from "node:crypto"

// Writes one cloud event through recordFileEvent against a real, migrated
// Postgres named by FILES_TEST_DATABASE_URL; skipped without one.
const url = process.env.FILES_TEST_DATABASE_URL
if (url) process.env.DATABASE_URL = url

const TAG = `evt${randomBytes(3).toString("hex")}`
const ids: string[] = []

const run = url ? test : test.skip

afterAll(async () => {
  if (!url || !ids.length) return
  const { db } = await import("@/lib/db")
  const { inArray } = await import("drizzle-orm")
  const { cloudEvents } = await import("@/lib/db/schema")
  await db.delete(cloudEvents).where(inArray(cloudEvents.id, ids))
})

run("recordFileEvent writes an event that reads back", async () => {
  const { db } = await import("@/lib/db")
  const { eq } = await import("drizzle-orm")
  const { cloudEvents } = await import("@/lib/db/schema")
  const { recordFileEvent } = await import("@/lib/actions/files-events")
  const nodeId = crypto.randomUUID()
  const spaceId = crypto.randomUUID()
  const id = await db.transaction((tx) =>
    recordFileEvent(tx, {
      kind: "link_open",
      actorId: null,
      nodeId,
      nodeName: `${TAG}.txt`,
      spaceId,
    })
  )
  ids.push(id)
  const [row] = await db
    .select()
    .from(cloudEvents)
    .where(eq(cloudEvents.id, id))
  expect(row.kind).toBe("link_open")
  expect(row.actorId).toBeNull()
  expect(row.nodeId).toBe(nodeId)
  expect(row.nodeName).toBe(`${TAG}.txt`)
  expect(row.spaceId).toBe(spaceId)
  expect(row.detail).toBeNull()
  expect(row.at).toBeInstanceOf(Date)
})
