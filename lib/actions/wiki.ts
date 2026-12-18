import { asc, desc, eq, sql } from "drizzle-orm"
import { z } from "zod"

import { isAdmin } from "@/lib/actions/authz"
import { type Actor, defineAction, Refusal } from "@/lib/actions/define"
import { pageLinks, writeLinks } from "@/lib/actions/wiki-links"
import { db } from "@/lib/db"
import { user, wikiFiles, wikiPages, wikiRevisions } from "@/lib/db/schema"
import { holdsSecret, lintPage } from "@/lib/wiki/lint"
import {
  nameOf,
  onCategoriesChanged,
  wikiCategoryList,
} from "@/lib/actions/wiki-categories"
import {
  hitSection,
  isStory,
  looseTerms,
  outline,
  pagePath,
  score,
  searchTerms,
  section,
  snippet,
} from "@/lib/wiki/pages"

const summaryColumns = {
  path: wikiPages.path,
  category: wikiPages.category,
  title: wikiPages.title,
  summary: wikiPages.summary,
  order: wikiPages.order,
  sensitive: wikiPages.sensitive,
  happenedOn: wikiPages.happenedOn,
  updatedAt: wikiPages.updatedAt,
}

// What the MCP instructions list as the wiki's topics: rebuilt after any
// save, so a new page or a new category shows on the next connection.
let directory: string | null = null
const forgetDirectory = () => {
  directory = null
}
onCategoriesChanged(forgetDirectory)

/** About one line per document category: its page titles, for the MCP
 * instructions. Story pages (people, events) are not topics to look up. */
export async function wikiDirectory() {
  if (directory !== null) return directory
  const [rows, categories] = await Promise.all([
    db
      .select({ category: wikiPages.category, title: wikiPages.title })
      .from(wikiPages)
      .orderBy(asc(wikiPages.order), asc(wikiPages.title)),
    wikiCategoryList(),
  ])
  directory = categories
    .filter((c) => !isStory(c.slug))
    .map((c) => {
      const titles = rows.filter((r) => r.category === c.slug)
      if (!titles.length) return null
      const shown = titles.slice(0, 8).map((r) => r.title)
      const more = titles.length > 8 ? ` and ${titles.length - 8} more` : ""
      return `- ${c.title}: ${shown.join(", ")}${more}`
    })
    .filter(Boolean)
    .join("\n")
  return directory
}

export const listWikiPages = defineAction({
  name: "list_wiki_pages",
  title: "Wiki 目錄",
  description:
    "Every page of the lab wiki, by category in reading order: path, category, title, summary, sensitive (holds credentials), happenedOn (an event's day) and updatedAt. Use it to see what the wiki covers; use search to find a fact.",
  kind: "query",
  input: z.object({}),
  run: async () => {
    return db
      .select(summaryColumns)
      .from(wikiPages)
      .orderBy(asc(wikiPages.order), asc(wikiPages.title))
  },
})

/** Wiki pages for a query, best first, with the section the first hit sits
 * under and a short snippet. Pages holding every term come first; when
 * fewer than the limit do, pages sharing most of the question's words and
 * character pairs follow, so a whole question still finds its page. */
export async function searchWiki(query: string, limit = 10) {
  const terms = searchTerms(query)
  if (!terms.length) return []
  const [rows, categories] = await Promise.all([
    db.select({ ...summaryColumns, body: wikiPages.body }).from(wikiPages),
    wikiCategoryList(),
  ])
  const text = (row: (typeof rows)[number]) =>
    `${row.title}\n${row.summary}\n${row.body}`.toLowerCase()
  const strict = rows
    .filter((row) => terms.every((t) => text(row).includes(t)))
    .map((row) => ({
      row,
      hits: terms,
      rank: 1000 + score({ ...row, aliases: [] }, terms),
    }))
  const loose = looseTerms(terms)
  const extra =
    strict.length >= limit || !loose.length
      ? []
      : rows
          .filter((row) => !strict.some((s) => s.row === row))
          .map((row) => {
            const hits = loose.filter((t) => text(row).includes(t))
            return {
              row,
              hits,
              rank:
                (hits.length / loose.length) * 100 +
                hits.filter((t) => row.title.toLowerCase().includes(t)).length *
                  30 +
                score({ ...row, aliases: [] }, hits) / 10,
            }
          })
          .filter((r) => r.hits.length / loose.length >= 0.5)
  return [...strict, ...extra]
    .sort((a, b) => b.rank - a.rank)
    .slice(0, limit)
    .map(({ row: { body, ...page }, hits }) => {
      const heading = hitSection(body, hits)
      const category = nameOf(categories, page.category)
      return {
        ...page,
        categoryTitle: category.title,
        categoryEmoji: category.emoji,
        section: heading && { slug: heading.slug, title: heading.text },
        snippet: snippet(body, hits, 120),
      }
    })
}

export const searchWikiPages = defineAction({
  name: "search_wiki",
  title: "搜尋 Wiki",
  description:
    "Search only the lab wiki: pages best first, each with the section of the first hit and a short snippet; open one with get_wiki_page and section. Unlike search, it never returns the member's messages or photos, so its results may be shown to others.",
  kind: "query",
  input: z.object({
    query: z.string().trim().min(1).max(200),
    limit: z.number().int().min(1).max(20).default(8),
  }),
  run: async (_actor, { query, limit }) => ({
    pages: await searchWiki(query, limit),
  }),
})

export const getWikiPage = defineAction({
  name: "get_wiki_page",
  title: "讀 Wiki 頁",
  description:
    "One page of the lab wiki, which holds how the lab's own systems and processes work (B09, Carrel, prplOS, 口試, 便當) and the lab's own story (people, events, places, running jokes): read it before answering from general knowledge. path is the page or any of its old paths. Without section it returns the fields, the outline (heading level, text and slug) and the whole Markdown body; with section (a slug from the outline or from search, or the heading text) only that section, which saves tokens on a long page. Also owner, sensitive, sources, revision (pass it back as baseRevision when saving), memberId and member (a person page's member), happenedOn (an event's day), linkedFrom (pages linking here, newest story first; a member who took themselves off a page is not listed on their person page), photos (pictures and album pages on those pages), titles (the title of each page the text links to) and hidden (person pages whose member took themselves off this page: name them without a link).",
  kind: "query",
  input: z.object({
    path: z.string().trim().min(1).max(300),
    section: z.string().trim().min(1).max(200).optional(),
  }),
  run: async (actor, input) => {
    const path = input.path.replace(/^\/+(wiki\/)?|\/+$/g, "")
    const [page] = await db
      .select({
        id: wikiPages.id,
        ...summaryColumns,
        body: wikiPages.body,
        sources: wikiPages.sources,
        oldPaths: wikiPages.oldPaths,
        memberId: wikiPages.memberId,
        revision: wikiPages.revision,
        owner: user.name,
      })
      .from(wikiPages)
      .leftJoin(user, eq(user.id, wikiPages.ownerId))
      .where(
        sql`${wikiPages.path} = ${path} or ${wikiPages.oldPaths} ? ${path}`
      )
      .limit(1)
    if (!page) throw new Refusal(`找不到 ${path}`)
    const { body, ...fields } = page
    const part = input.section ? section(body, input.section) : body
    if (part === null) throw new Refusal(`這頁沒有「${input.section}」這段`)
    const category = nameOf(await wikiCategoryList(), page.category)
    return {
      ...fields,
      categoryLabel: category.title,
      categoryEmoji: category.emoji,
      outline: outline(body),
      body: part,
      ...(await pageLinks(actor, page)),
    }
  },
  card: {
    kind: "wiki",
    path: "/wiki/:id+",
    not: /^(new|timeline|(files|legacy)\/.*)$/,
    input: (path) => ({ path }),
    render: (page) => ({
      title: page.title,
      detail: page.summary || page.categoryLabel,
    }),
  },
})

export const listWikiRevisions = defineAction({
  name: "list_wiki_revisions",
  title: "Wiki 版本",
  description:
    "The saved versions of one wiki page, newest first: revision, title, author name, via (web, mcp or api), reason and createdAt.",
  kind: "query",
  input: z.object({ path: pagePath }),
  run: async (_actor, { path }) =>
    db
      .select({
        revision: wikiRevisions.revision,
        title: wikiRevisions.title,
        author: user.name,
        via: wikiRevisions.via,
        reason: wikiRevisions.reason,
        createdAt: wikiRevisions.createdAt,
      })
      .from(wikiRevisions)
      .innerJoin(wikiPages, eq(wikiPages.id, wikiRevisions.pageId))
      .leftJoin(user, eq(user.id, wikiRevisions.authorId))
      .where(eq(wikiPages.path, path))
      .orderBy(desc(wikiRevisions.revision)),
})

const pageInput = {
  path: pagePath,
  // Checked against the table in writePage, so the list stays in one place.
  category: z.string(),
  title: z.string().trim().min(1, "請填標題").max(200),
  summary: z.string().trim().max(300).default(""),
  body: z.string().max(200_000),
  reason: z.string().trim().max(300).default(""),
  memberId: z.uuid().nullable().optional(),
  happenedOn: z.iso.date().nullable().optional(),
}

type PageFields = {
  path: string
  category: string
  title: string
  summary: string
  body: string
  reason: string
  order?: number
  sources?: string[]
  oldPaths?: string[]
  updatedAt?: Date
  memberId?: string | null
  happenedOn?: string | null
}

/** Refuses a category that does not exist, naming the ones that do, so a
 * near-duplicate is never made by accident: add_wiki_category makes one. */
async function checkCategory(slug: string) {
  const categories = await wikiCategoryList()
  if (categories.some((c) => c.slug === slug)) return
  throw new Refusal(
    `沒有「${slug}」這個分類。現有的分類：${categories.map((c) => `${c.slug}（${c.title}）`).join("、")}。都不合適時先新增分類。`
  )
}

/** A member belongs on a person page, a day on an event page; refuses
 * either elsewhere, and a member who already has a page. */
async function checkStoryFields(input: PageFields) {
  if (input.memberId && input.category !== "people")
    throw new Refusal("只有人物頁可以綁定成員")
  if (input.happenedOn && input.category !== "events")
    throw new Refusal("只有事件頁有發生日期")
  if (!input.memberId) return
  const [taken] = await db
    .select({ path: wikiPages.path })
    .from(wikiPages)
    .where(eq(wikiPages.memberId, input.memberId))
  if (taken && taken.path !== input.path)
    throw new Refusal(`這位成員已經有人物頁 ${taken.path}`)
}

/** Writes one page and its new revision. Refuses a page that breaks the
 * writing rules, or one changed since baseRevision. */
/** Who a person page is about decides who may take themselves off the
 * pages naming them, so only that member (binding or unbinding themselves)
 * or a portal admin changes it; anyone may still edit the text. */
async function checkBinding(
  actor: Actor,
  stored: string | null,
  next: string | null
) {
  if (next === stored) return
  const own =
    (stored === null && next === actor.userId) ||
    (stored === actor.userId && next === null)
  if (own || (await isAdmin(actor, "portal"))) return
  throw new Refusal("人物頁綁定的成員只能由本人或管理員變更")
}

async function writePage(
  actor: Actor,
  input: PageFields,
  check: { baseRevision?: number; any?: boolean }
) {
  await checkCategory(input.category)
  const problems = lintPage(input)
  if (problems.length)
    throw new Refusal(
      `還不能存，請照 writing/wiki-style 改：\n${problems.map((p) => `- ${p.message}`).join("\n")}`
    )
  await checkStoryFields(input)
  const saved = await db.transaction(async (tx) => {
    const [current] = await tx
      .select({
        id: wikiPages.id,
        revision: wikiPages.revision,
        memberId: wikiPages.memberId,
      })
      .from(wikiPages)
      .where(eq(wikiPages.path, input.path))
      .for("update")
    if (current && !check.any && check.baseRevision !== current.revision)
      throw new Refusal("這頁剛被別人改過，請重新讀一次再改")
    // Moved out of people, a page drops its member; left out, it keeps it.
    const stored = current?.memberId ?? null
    const memberId =
      input.category !== "people"
        ? null
        : input.memberId !== undefined
          ? input.memberId
          : stored
    await checkBinding(actor, stored, memberId)
    const fields = {
      category: input.category,
      title: input.title,
      summary: input.summary,
      body: input.body,
      sensitive: holdsSecret(input.body),
      updatedAt: input.updatedAt ?? new Date(),
      updatedBy: actor.userId,
      ...(input.order !== undefined ? { order: input.order } : {}),
      ...(input.sources ? { sources: input.sources } : {}),
      ...(input.oldPaths ? { oldPaths: input.oldPaths } : {}),
      memberId,
      // Moved out of events, a page drops its day.
      ...(input.category !== "events"
        ? { happenedOn: null }
        : input.happenedOn !== undefined
          ? { happenedOn: input.happenedOn }
          : {}),
    }
    const revision = (current?.revision ?? 0) + 1
    const [page] = current
      ? await tx
          .update(wikiPages)
          .set({ ...fields, revision })
          .where(eq(wikiPages.id, current.id))
          .returning({ id: wikiPages.id, sensitive: wikiPages.sensitive })
      : await tx
          .insert(wikiPages)
          .values({ ...fields, path: input.path, ownerId: actor.userId })
          .returning({ id: wikiPages.id, sensitive: wikiPages.sensitive })
    await writeLinks(tx, page.id, input.body)
    await tx.insert(wikiRevisions).values({
      pageId: page.id,
      revision,
      title: input.title,
      body: input.body,
      authorId: actor.userId,
      via: actor.via,
      reason: input.reason,
    })
    return { path: input.path, revision, sensitive: page.sensitive }
  })
  forgetDirectory()
  return saved
}

export const saveWikiPage = defineAction({
  name: "save_wiki_page",
  title: "存 Wiki 頁",
  description:
    "Create or change a wiki page; it is live at once and the old text stays as a revision. Read the page with get_wiki_page first and pass its revision as baseRevision, so a change made meanwhile is not overwritten (leave it out only for a new page). reason is one sentence saying why. A page whose text holds a password or key is marked sensitive by itself. It is refused, with what to change, when it breaks the writing rules a program can check (read writing/wiki-style first): a lowercase kebab path under a category, a Chinese noun-phrase title of at most 20 units with no numbering or brackets, names cased as listed (WinLab, prplOS, BlueField, Kubernetes), a space between Chinese and Latin text, a one-line summary, no # heading, and closing ## 相關頁面 and ## 來源 sections. category is a slug from list_wiki_categories; an unknown one is refused with the list (add_wiki_category adds one). Story pages (category people, events, places or lore) skip the summary, length and closing sections and may title a person in any script; their path sits under the category (people/cindy). Link to another page with [[path]] or [[path|label]]; pasted GitHub, GitLab and album URLs and /wiki/files pictures are recorded too, so each page lists what links to it. memberId ties a person page to a member (list_members gives ids; leave it out for someone outside the lab): only that member, binding or unbinding themselves, or a portal admin may change it, and moving a bound page out of people counts as unbinding. happenedOn is an event's day. Leave either out to keep it, or pass null to clear it.",
  kind: "mutation",
  additive: true,
  input: z.object({
    ...pageInput,
    baseRevision: z.number().int().min(1).optional(),
  }),
  run: async (actor, { baseRevision, ...input }) =>
    writePage(actor, input, { baseRevision }),
})

export const importWikiPage = defineAction({
  name: "import_wiki_page",
  title: "匯入 Wiki 頁",
  description:
    "Portal admins only: write a page moved from the old wiki with the fields save_wiki_page leaves alone: order within its category, sources, oldPaths (the old addresses that open it) and updatedAt from the old site. Overwrites any page at that path, keeping the old text as a revision. The writing rules apply as for save_wiki_page.",
  kind: "mutation",
  admin: "portal",
  input: z.object({
    ...pageInput,
    order: z.number().int().min(0).max(10_000),
    sources: z.array(z.string().trim().min(1).max(2048)).max(50),
    oldPaths: z.array(z.string().trim().min(1).max(300)).max(20),
    updatedAt: z.iso.datetime(),
  }),
  run: async (actor, input) =>
    writePage(
      actor,
      { ...input, updatedAt: new Date(input.updatedAt) },
      { any: true }
    ),
})

const fileName = z
  .string()
  .trim()
  .regex(
    /^[a-z0-9]+(-[a-z0-9]+)*\.(png|jpe?g|gif|webp|svg|pdf)$/,
    "檔名只能用小寫英文、數字與連字號，副檔名 png、jpg、gif、webp、svg 或 pdf"
  )

const fileTypes: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  pdf: "application/pdf",
}

export const uploadWikiFile = defineAction({
  name: "upload_wiki_file",
  title: "上傳 Wiki 圖片",
  description:
    "Store a picture or PDF for wiki pages, up to 5 MB, as base64. A page shows it with ![alt](/wiki/files/<name>). name is lowercase kebab with its extension, for example b09-topology.png; an existing name is refused so a page never changes under someone else.",
  kind: "mutation",
  additive: true,
  input: z.object({
    name: fileName,
    base64: z.string().max(7_000_000),
  }),
  run: async (actor, { name, base64 }) => {
    const data = Buffer.from(base64, "base64")
    if (!data.length || data.length > 5 * 1024 * 1024)
      throw new Refusal("檔案要在 5 MB 以內")
    const [row] = await db
      .insert(wikiFiles)
      .values({
        name,
        type: fileTypes[name.split(".").pop()!],
        data,
        uploadedBy: actor.userId,
      })
      .onConflictDoNothing()
      .returning({ name: wikiFiles.name })
    if (!row) throw new Refusal(`${name} 已經有了，請換一個檔名`)
    return { name, url: `/wiki/files/${name}`, bytes: data.length }
  },
})

/** One stored file for the /wiki/files route, or null. */
export async function readWikiFile(name: string) {
  const [row] = await db
    .select({ type: wikiFiles.type, data: wikiFiles.data })
    .from(wikiFiles)
    .where(eq(wikiFiles.name, name))
  return row ?? null
}
