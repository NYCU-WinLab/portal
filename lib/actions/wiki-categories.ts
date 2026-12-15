import { asc, count, eq, sql } from "drizzle-orm"
import { z } from "zod"

import { defineAction, Refusal } from "@/lib/actions/define"
import { db } from "@/lib/db"
import { wikiCategories, wikiPages } from "@/lib/db/schema"
import { categorySlug, reservedSlugs } from "@/lib/wiki/pages"

export type WikiCategory = {
  slug: string
  title: string
  emoji: string
  order: number
  system: boolean
}

const columns = {
  slug: wikiCategories.slug,
  title: wikiCategories.title,
  emoji: wikiCategories.emoji,
  order: wikiCategories.order,
  system: wikiCategories.system,
}

/** Every category in reading order. */
export async function wikiCategoryList(): Promise<WikiCategory[]> {
  return db
    .select(columns)
    .from(wikiCategories)
    .orderBy(asc(wikiCategories.order), asc(wikiCategories.slug))
}

/** A category's name and emoji by slug; an unknown slug shows as itself. */
export function nameOf(list: WikiCategory[], slug: string) {
  return list.find((c) => c.slug === slug) ?? { title: slug, emoji: "" }
}

// Cleared by the wiki's own directory cache (lib/actions/wiki.ts) when a
// category changes, so the MCP instructions name the new one.
const listeners: (() => void)[] = []
export const onCategoriesChanged = (listener: () => void) =>
  listeners.push(listener)
const changed = () => listeners.forEach((listener) => listener())

const title = z.string().trim().min(1, "請填分類名稱").max(20)
/** One emoji: a single grapheme that is a pictograph. */
const emoji = z
  .string()
  .trim()
  .refine(
    (value) =>
      [...new Intl.Segmenter().segment(value)].length === 1 &&
      /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(value),
    "請選 1 個 emoji"
  )

/** Refuses a title another category already has. */
async function checkTitle(name: string, except?: string) {
  const [taken] = await db
    .select({ slug: wikiCategories.slug })
    .from(wikiCategories)
    .where(sql`lower(${wikiCategories.title}) = lower(${name})`)
  if (taken && taken.slug !== except)
    throw new Refusal(`已經有「${name}」這個分類（${taken.slug}）`)
}

export const listWikiCategories = defineAction({
  name: "list_wiki_categories",
  title: "Wiki 分類",
  description:
    "The wiki's categories in reading order: slug (the first folder of a page's path, and save_wiki_page's category), title, emoji, order, system (people, events, places and lore carry a member, a day or the timeline and cannot be removed) and pages (how many pages it holds).",
  kind: "query",
  input: z.object({}),
  run: async () => {
    const rows = await db
      .select({ ...columns, pages: count(wikiPages.id) })
      .from(wikiCategories)
      .leftJoin(wikiPages, eq(wikiPages.category, wikiCategories.slug))
      .groupBy(wikiCategories.slug)
      .orderBy(asc(wikiCategories.order), asc(wikiCategories.slug))
    return { categories: rows }
  },
})

export const addWikiCategory = defineAction({
  name: "add_wiki_category",
  title: "新增 Wiki 分類",
  description:
    "Adds a category at the end when none of list_wiki_categories fits a page; any member. slug is lowercase kebab (it becomes the first folder of its pages' paths), title is the Chinese name members see, emoji is one emoji shown before it. Refused when the slug or the title is taken, so check the list first.",
  kind: "mutation",
  additive: true,
  input: z.object({ slug: categorySlug, title, emoji }),
  run: async (actor, input) => {
    if (reservedSlugs.includes(input.slug))
      throw new Refusal(`「${input.slug}」是 Wiki 自己的網址，請換一個代號`)
    await checkTitle(input.title)
    const [row] = await db
      .insert(wikiCategories)
      .values({
        ...input,
        order: sql`(select coalesce(max(${wikiCategories.order}), 0) + 1 from ${wikiCategories})`,
        createdBy: actor.userId,
      })
      .onConflictDoNothing()
      .returning(columns)
    if (!row) throw new Refusal(`已經有「${input.slug}」這個分類代號`)
    changed()
    return row
  },
})

export const updateWikiCategory = defineAction({
  name: "update_wiki_category",
  title: "修改 Wiki 分類",
  description:
    "Portal admins only: rename a category, change its emoji, or move it (order, smaller first). Its slug and its pages stay as they are.",
  kind: "mutation",
  admin: "portal",
  idempotent: true,
  input: z.object({
    slug: categorySlug,
    title: title.optional(),
    emoji: emoji.optional(),
    order: z.number().int().min(0).max(10_000).optional(),
  }),
  run: async (_actor, { slug, ...change }) => {
    if (change.title) await checkTitle(change.title, slug)
    const [row] = await db
      .update(wikiCategories)
      .set(change)
      .where(eq(wikiCategories.slug, slug))
      .returning(columns)
    if (!row) throw new Refusal(`沒有「${slug}」這個分類`)
    changed()
    return row
  },
})

export const removeWikiCategory = defineAction({
  name: "remove_wiki_category",
  title: "刪除 Wiki 分類",
  description:
    "Portal admins only: remove a category that holds no page. A system category (people, events, places, lore) is never removed; move or delete its pages first otherwise.",
  kind: "mutation",
  admin: "portal",
  input: z.object({ slug: categorySlug }),
  run: async (_actor, { slug }) => {
    const removed = await db.transaction(async (tx) => {
      const [row] = await tx
        .select({ system: wikiCategories.system })
        .from(wikiCategories)
        .where(eq(wikiCategories.slug, slug))
        .for("update")
      if (!row) throw new Refusal(`沒有「${slug}」這個分類`)
      if (row.system) throw new Refusal("這個分類有特別用途，不能刪")
      const [{ pages }] = await tx
        .select({ pages: count() })
        .from(wikiPages)
        .where(eq(wikiPages.category, slug))
      if (pages > 0)
        throw new Refusal(`這個分類還有 ${pages} 頁，先把它們移到別的分類`)
      await tx.delete(wikiCategories).where(eq(wikiCategories.slug, slug))
      return true
    })
    changed()
    return { slug, removed }
  },
})
