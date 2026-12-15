import { afterAll, beforeAll, expect, test } from "bun:test"
import { randomBytes } from "node:crypto"

// Runs the wiki category actions against a real, migrated Postgres named by
// WIKI_TEST_DATABASE_URL and is skipped without one. It makes its own
// members, categories and pages (tagged, removed afterwards). Run it alone:
//   WIKI_TEST_DATABASE_URL=… bun test lib/actions/wiki-categories.db.test.ts
const url = process.env.WIKI_TEST_DATABASE_URL
if (url) process.env.DATABASE_URL = url

const TAG = `wct${randomBytes(3).toString("hex")}`

const { db } = await import("@/lib/db")
const { eq, inArray, like } = await import("drizzle-orm")
const schema = await import("@/lib/db/schema")
const { Refusal, runAction } = await import("@/lib/actions/define")
const categories = await import("@/lib/actions/wiki-categories")
const wiki = await import("@/lib/actions/wiki")

type Actor = { userId: string; via: "web" }
let member: Actor
let admin: Actor
const slugs: string[] = []

const run = <O>(action: unknown, actor: Actor, input: unknown) =>
  runAction(action as never, actor, input) as Promise<O>

async function refused(promise: Promise<unknown>, words?: string) {
  const error = await promise.then(
    () => null,
    (e: unknown) => e
  )
  expect(error).toBeInstanceOf(Refusal)
  if (words) expect((error as Error).message).toContain(words)
}

async function makeUser(name: string): Promise<Actor> {
  const [row] = await db
    .insert(schema.user)
    .values({ name, email: `${name}@${TAG}.test`, emailVerified: true })
    .returning({ id: schema.user.id })
  return { userId: row.id, via: "web" }
}

const maybe = url ? test : test.skip

beforeAll(async () => {
  if (!url) return
  member = await makeUser(`${TAG}-member`)
  admin = await makeUser(`${TAG}-admin`)
  await db.insert(schema.admins).values({ userId: admin.userId, app: "portal" })
})

afterAll(async () => {
  if (!url) return
  await db
    .delete(schema.wikiPages)
    .where(like(schema.wikiPages.path, `${TAG}%`))
  await db
    .delete(schema.wikiCategories)
    .where(inArray(schema.wikiCategories.slug, slugs.length ? slugs : ["-"]))
  await db.delete(schema.user).where(like(schema.user.email, `%@${TAG}.test`))
})

maybe("the 12 seeded categories are listed in order", async () => {
  const { categories: list } = await run<{
    categories: { slug: string; system: boolean }[]
  }>(categories.listWikiCategories, member, {})
  const seeded = list.map((c) => c.slug).filter((s) => !s.startsWith("wct"))
  expect(seeded.slice(0, 3)).toEqual(["start", "life", "writing"])
  expect(
    list
      .filter((c) => c.system)
      .map((c) => c.slug)
      .sort()
  ).toEqual(["events", "lore", "people", "places"])
})

maybe(
  "a member adds a category; a taken slug or title is refused",
  async () => {
    slugs.push(TAG)
    const added = await run<{ slug: string; order: number }>(
      categories.addWikiCategory,
      member,
      { slug: TAG, title: `讀書會${TAG}`, emoji: "📚" }
    )
    expect(added.slug).toBe(TAG)
    await refused(
      run(categories.addWikiCategory, member, {
        slug: TAG,
        title: `另一個${TAG}`,
        emoji: "📚",
      }),
      TAG
    )
    await refused(
      run(categories.addWikiCategory, member, {
        slug: `${TAG}-b`,
        title: `讀書會${TAG}`,
        emoji: "📚",
      }),
      "已經有"
    )
    await refused(
      run(categories.addWikiCategory, member, {
        slug: "timeline",
        title: `時間${TAG}`,
        emoji: "📚",
      })
    )
    // Two emoji fail the input check before the action runs.
    expect(
      run(categories.addWikiCategory, member, {
        slug: `${TAG}-c`,
        title: `兩個${TAG}`,
        emoji: "📚📚",
      })
    ).rejects.toThrow("請選 1 個 emoji")
  }
)

maybe("only an admin renames or removes", async () => {
  await refused(
    run(categories.updateWikiCategory, member, { slug: TAG, emoji: "📖" })
  )
  await refused(run(categories.removeWikiCategory, member, { slug: TAG }))
  const renamed = await run<{ emoji: string }>(
    categories.updateWikiCategory,
    admin,
    { slug: TAG, emoji: "📖" }
  )
  expect(renamed.emoji).toBe("📖")
})

maybe("a page saves only under an existing category", async () => {
  await refused(
    run(wiki.saveWikiPage, member, {
      path: `${TAG}x/page`,
      category: `${TAG}x`,
      title: "測試頁",
      summary: "測試",
      body: "內容\n\n## 相關頁面\n\n## 來源\n",
    }),
    "現有的分類"
  )
})

maybe("a category with a page, or a system one, is not removed", async () => {
  await db.insert(schema.wikiPages).values({
    path: `${TAG}/page`,
    category: TAG,
    title: "測試頁",
    body: "內容",
  })
  await refused(
    run(categories.removeWikiCategory, admin, { slug: TAG }),
    "還有 1 頁"
  )
  await refused(run(categories.removeWikiCategory, admin, { slug: "people" }))
  await db
    .delete(schema.wikiPages)
    .where(eq(schema.wikiPages.path, `${TAG}/page`))
  const done = await run<{ removed: boolean }>(
    categories.removeWikiCategory,
    admin,
    { slug: TAG }
  )
  expect(done.removed).toBe(true)
})
