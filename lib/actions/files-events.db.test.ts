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

// The permission rule of list_file_events: a member sees the events in their
// own space and their own acts elsewhere, never another member's space.
run("listFileEvents shows own space and own acts, not others'", async () => {
  process.env.FILES_URL = "http://127.0.0.1:1"
  process.env.FILES_KEYS ??= "test"
  const { db } = await import("@/lib/db")
  const { inArray } = await import("drizzle-orm")
  const schema = await import("@/lib/db/schema")
  const { recordFileEvent, listFileEvents } =
    await import("@/lib/actions/files-events")
  const { runAction } = await import("@/lib/actions/define")
  const users: string[] = []
  const spacesMade: string[] = []
  for (const key of ["a", "b"]) {
    const [u] = await db
      .insert(schema.user)
      .values({
        name: `${TAG} ${key}`,
        username: `${TAG}-${key}`,
        email: `${key}@${TAG}.test`,
        emailVerified: true,
      })
      .returning({ id: schema.user.id })
    users.push(u.id)
    const [s] = await db
      .insert(schema.cloudSpaces)
      .values({ userId: u.id })
      .returning({ id: schema.cloudSpaces.id })
    spacesMade.push(s.id)
  }
  const [a, b] = users
  const [spaceA, spaceB] = spacesMade
  const node = crypto.randomUUID()
  const add = async (
    kind: "upload" | "download",
    actorId: string | null,
    spaceId: string,
    name: string
  ) =>
    ids.push(
      await recordFileEvent(db, {
        kind,
        actorId,
        nodeId: node,
        spaceId,
        nodeName: `${TAG}-${name}`,
      })
    )
  await add("upload", a, spaceA, "own")
  await add("download", b, spaceA, "by-other-in-mine")
  await add("download", null, spaceA, "anonymous")
  await add("download", a, spaceB, "mine-elsewhere")
  await add("upload", b, spaceB, "theirs")
  try {
    const actor = { userId: a, via: "web" } as never
    const seen = async (cursor?: string) =>
      runAction(listFileEvents as never, actor, { cursor }) as Promise<{
        events: { node_name: string; own: boolean }[]
        next_cursor: string | null
      }>
    const { events, next_cursor } = await seen()
    const names = events
      .map((e) => e.node_name)
      .filter((n) => n.startsWith(TAG))
    expect(names.sort()).toEqual(
      ["own", "by-other-in-mine", "anonymous", "mine-elsewhere"]
        .map((n) => `${TAG}-${n}`)
        .sort()
    )
    expect(events.find((e) => e.node_name === `${TAG}-own`)?.own).toBe(true)
    expect(
      events.find((e) => e.node_name === `${TAG}-by-other-in-mine`)?.own
    ).toBe(false)
    expect(next_cursor === null || typeof next_cursor === "string").toBe(true)
  } finally {
    await db
      .delete(schema.cloudEvents)
      .where(inArray(schema.cloudEvents.id, ids))
    await db
      .delete(schema.cloudSpaces)
      .where(inArray(schema.cloudSpaces.id, spacesMade))
    await db.delete(schema.user).where(inArray(schema.user.id, users))
  }
})
