import { afterAll, beforeAll, expect, test } from "bun:test"
import { randomBytes } from "node:crypto"

// Announcements in the inbox against a real, migrated Postgres named by
// INBOX_TEST_DATABASE_URL; skipped without one.
const url = process.env.INBOX_TEST_DATABASE_URL
if (url) process.env.DATABASE_URL = url

const TAG = `antest${randomBytes(3).toString("hex")}`

const { db } = await import("@/lib/db")
const { inArray, sql } = await import("drizzle-orm")
const schema = await import("@/lib/db/schema")
const { runAction } = await import("@/lib/actions/define")
const ib = await import("@/lib/actions/inbox")
const bl = await import("@/lib/actions/bulletin")

type Actor = { userId: string; via: "web" | "mcp" }
let me: Actor
const ids: string[] = []
const run = <O>(action: unknown, actor: Actor, input: unknown) =>
  runAction(action as never, actor, input) as Promise<O>
type Inbox = { announcements: { id: string; title: string }[] }

beforeAll(async () => {
  if (!url) return
  const [row] = await db
    .insert(schema.user)
    .values({
      name: TAG,
      username: TAG,
      email: `${TAG}@x.test`,
      emailVerified: true,
    })
    .returning({ id: schema.user.id })
  me = { userId: row.id, via: "web" }
  const rows = await db
    .insert(schema.announcements)
    .values([
      { title: `${TAG} new`, content: "x".repeat(300), authorId: row.id },
      {
        title: `${TAG} old`,
        content: "old",
        authorId: row.id,
        createdAt: sql`now() - interval '40 days'`,
      },
    ])
    .returning({ id: schema.announcements.id })
  ids.push(...rows.map((r) => r.id))
})

afterAll(async () => {
  if (!url) return
  await db
    .delete(schema.announcements)
    .where(inArray(schema.announcements.id, ids))
  await db.delete(schema.user).where(inArray(schema.user.id, [me.userId]))
})

const mine = async (actor: Actor, input = {}) =>
  (await run<Inbox>(ib.listMyInbox, actor, input)).announcements.filter((a) =>
    a.title.startsWith(TAG)
  )

test.skipIf(!url)(
  "an unread announcement of the last 30 days is in the inbox",
  async () => {
    expect((await mine(me)).map((a) => a.title)).toEqual([`${TAG} new`])
    expect(await mine(me, { kind: "task" })).toEqual([])
  }
)

test.skipIf(!url)(
  "an agent reading it does not mark it read; the member on the web does",
  async () => {
    const agent = { ...me, via: "mcp" as const }
    const got = await run<{ read: boolean; content: string }>(
      bl.getAnnouncement,
      agent,
      { id: ids[0] }
    )
    expect(got.read).toBe(false)
    expect(got.content).toHaveLength(300)
    expect(await mine(agent)).toHaveLength(1)
    await run(bl.markAnnouncementRead, me, { id: ids[0] })
    expect(await mine(me)).toEqual([])
    await run(bl.markAnnouncementRead, me, { id: ids[0], unread: true })
    expect(await mine(me)).toHaveLength(1)
  }
)
