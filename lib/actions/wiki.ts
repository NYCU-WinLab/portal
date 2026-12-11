import { and, asc, desc, eq, ilike, or, sql } from "drizzle-orm"
import { z } from "zod"

import { defineAction, Refusal } from "@/lib/actions/define"
import { lintPage } from "@/lib/wiki/lint"
import { db } from "@/lib/db"
import { user, wikiPages, wikiRevisions } from "@/lib/db/schema"
import {
  categoryKeys,
  hitSection,
  isStale,
  outline,
  pagePath,
  score,
  searchTerms,
  section,
  snippet,
} from "@/lib/wiki/pages"

const taipeiDay = () =>
  new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Taipei" })

const summaryColumns = {
  path: wikiPages.path,
  category: wikiPages.category,
  title: wikiPages.title,
  summary: wikiPages.summary,
  verifiedAt: wikiPages.verifiedAt,
  updatedAt: wikiPages.updatedAt,
}

export const listWikiPages = defineAction({
  name: "list_wiki_pages",
  title: "Wiki 目錄",
  description:
    "Every page of the lab wiki: path, category, title, summary, verifiedAt (the day someone last checked it against reality, or null), stale (true when not verified in the last 180 days) and updatedAt. Use it to see what the wiki covers; use search to find a fact.",
  kind: "query",
  input: z.object({}),
  run: async () => {
    const rows = await db
      .select(summaryColumns)
      .from(wikiPages)
      .orderBy(asc(wikiPages.category), asc(wikiPages.title))
    return rows.map((row) => ({ ...row, stale: isStale(row.verifiedAt) }))
  },
})

/** Wiki pages that hold every term, best first, with the section the first
 * hit sits under and a short snippet. Shared by search and the wiki page. */
export async function searchWiki(query: string, limit = 10) {
  const terms = searchTerms(query)
  if (!terms.length) return []
  const like = (term: string) => `%${term.replace(/[\\%_]/g, "\\$&")}%`
  const rows = await db
    .select({
      ...summaryColumns,
      body: wikiPages.body,
    })
    .from(wikiPages)
    .where(
      and(
        ...terms.map((term) =>
          or(
            ilike(wikiPages.title, like(term)),
            ilike(wikiPages.summary, like(term)),
            ilike(wikiPages.body, like(term))
          )
        )
      )
    )
  const rank = (row: (typeof rows)[number]) =>
    score({ ...row, aliases: [] }, terms)
  return rows
    .sort((a, b) => rank(b) - rank(a))
    .slice(0, limit)
    .map(({ body, ...page }) => {
      const heading = hitSection(body, terms)
      return {
        ...page,
        stale: isStale(page.verifiedAt),
        section: heading && { slug: heading.slug, title: heading.text },
        snippet: snippet(body, terms, 120),
      }
    })
}

export const getWikiPage = defineAction({
  name: "get_wiki_page",
  title: "讀 Wiki 頁",
  description:
    "One wiki page by path. Without section it returns the fields, the outline (heading level, text and slug) and the whole Markdown body; with section (a slug from the outline or search, or the heading text) only that section's Markdown, which saves tokens on a long page. Also owner, verifiedAt, stale, sources and revision (pass it back as baseRevision when saving).",
  kind: "query",
  input: z.object({
    path: pagePath,
    section: z.string().trim().min(1).max(200).optional(),
  }),
  run: async (_actor, input) => {
    const [page] = await db
      .select({
        id: wikiPages.id,
        ...summaryColumns,
        body: wikiPages.body,
        sources: wikiPages.sources,
        revision: wikiPages.revision,
        owner: user.name,
      })
      .from(wikiPages)
      .leftJoin(user, eq(user.id, wikiPages.ownerId))
      .where(
        or(
          eq(wikiPages.path, input.path),
          sql`${wikiPages.oldPaths} ? ${input.path}`
        )
      )
      .limit(1)
    if (!page) throw new Refusal(`找不到 ${input.path}`)
    const { body, ...fields } = page
    const part = input.section ? section(body, input.section) : body
    if (part === null) throw new Refusal(`這頁沒有「${input.section}」這段`)
    return {
      ...fields,
      stale: isStale(page.verifiedAt),
      outline: outline(body),
      body: part,
    }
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

export const saveWikiPage = defineAction({
  name: "save_wiki_page",
  title: "存 Wiki 頁",
  description:
    "Create or change a wiki page; it is live at once. It is refused, with what to change, when it breaks the writing rules a program can check (writing/wiki-style): lowercase kebab path, a Chinese noun-phrase title of at most 20 units with no numbering or brackets, names cased as listed (WinLab, prplOS, BlueField, Kubernetes), a space between Chinese and Latin text, a one-line summary, no # heading, and closing ## 相關頁面 and ## 來源 sections and the old text stays as a revision anyone can restore. Read the page with get_wiki_page first and pass its revision as baseRevision, so a change made meanwhile is not overwritten (leave it out only for a new page). reason is one sentence saying why. verified true also records that you checked the page against reality today.",
  kind: "mutation",
  additive: true,
  input: z.object({
    path: pagePath,
    category: z.enum(categoryKeys),
    title: z.string().trim().min(1, "請填標題").max(200),
    summary: z.string().trim().max(300).default(""),
    body: z.string().max(200_000),
    reason: z.string().trim().max(300).default(""),
    baseRevision: z.number().int().min(1).optional(),
    verified: z.boolean().default(false),
  }),
  run: async (actor, input) => {
    const problems = lintPage(input)
    if (problems.length)
      throw new Refusal(
        `還不能存，請照 writing/wiki-style 改：\n${problems.map((p) => `- ${p.message}`).join("\n")}`
      )
    return db.transaction(async (tx) => {
      const [current] = await tx
        .select({ id: wikiPages.id, revision: wikiPages.revision })
        .from(wikiPages)
        .where(eq(wikiPages.path, input.path))
        .for("update")
      if (current && input.baseRevision !== current.revision)
        throw new Refusal("這頁剛被別人改過，請重新載入再改")
      const fields = {
        category: input.category,
        title: input.title,
        summary: input.summary,
        body: input.body,
        updatedAt: new Date(),
        updatedBy: actor.userId,
        ...(input.verified ? { verifiedAt: taipeiDay() } : {}),
      }
      const revision = (current?.revision ?? 0) + 1
      const [page] = current
        ? await tx
            .update(wikiPages)
            .set({ ...fields, revision })
            .where(eq(wikiPages.id, current.id))
            .returning({ id: wikiPages.id })
        : await tx
            .insert(wikiPages)
            .values({ ...fields, path: input.path, ownerId: actor.userId })
            .returning({ id: wikiPages.id })
      await tx.insert(wikiRevisions).values({
        pageId: page.id,
        revision,
        title: input.title,
        body: input.body,
        authorId: actor.userId,
        via: actor.via,
        reason: input.reason,
      })
      return { path: input.path, revision }
    })
  },
})

export const verifyWikiPage = defineAction({
  name: "verify_wiki_page",
  title: "標記已驗證",
  description:
    "Record that the page still matches reality today: run it after checking a page's facts (commands, hosts, steps) and finding them right. It changes no text.",
  kind: "mutation",
  idempotent: true,
  input: z.object({ path: pagePath }),
  run: async (_actor, { path }) => {
    const [page] = await db
      .update(wikiPages)
      .set({ verifiedAt: taipeiDay() })
      .where(eq(wikiPages.path, path))
      .returning({ verifiedAt: wikiPages.verifiedAt })
    if (!page) throw new Refusal(`找不到 ${path}`)
    return page
  },
})
