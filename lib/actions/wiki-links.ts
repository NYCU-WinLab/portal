import { and, asc, desc, eq, inArray, sql } from "drizzle-orm"
import { z } from "zod"

import { type Actor, defineAction, Refusal } from "@/lib/actions/define"
import { db } from "@/lib/db"
import { user, wikiHiddenMentions, wikiLinks, wikiPages } from "@/lib/db/schema"
import { linkedPaths, parseLinks } from "@/lib/wiki/links"
import { pagePath } from "@/lib/wiki/pages"

// How wiki pages hang together: what a page links to (rewritten on every
// save), the pages that link to it, and members taking themselves off a
// page that names them.

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

/** How many linking pages and pictures one page lists at most. */
const LINKED_FROM_MAX = 200
const PHOTOS_MAX = 24
const IMAGE = /\.(png|jpe?g|gif|webp)$/

/** Replaces a page's links with the ones its text holds now. */
export async function writeLinks(tx: Tx, pageId: string, body: string) {
  await tx.delete(wikiLinks).where(eq(wikiLinks.pageId, pageId))
  const targets = parseLinks(body)
  if (targets.length)
    await tx
      .insert(wikiLinks)
      .values(targets.map((target) => ({ pageId, target })))
}

type LinkedPage = {
  id: string
  path: string
  memberId: string | null
  oldPaths: string[]
  body: string
}

/** Titles of the pages a text links to, by path; a missing one is absent. */
async function titlesFor(body: string) {
  const paths = linkedPaths(body)
  if (!paths.length) return {}
  const rows = await db
    .select({ path: wikiPages.path, title: wikiPages.title })
    .from(wikiPages)
    .where(inArray(wikiPages.path, paths))
  return Object.fromEntries(rows.map((r) => [r.path, r.title]))
}

/** Person pages whose member took themselves off this page. */
async function hiddenOn(pageId: string) {
  const rows = await db
    .select({ path: wikiPages.path })
    .from(wikiHiddenMentions)
    .innerJoin(wikiPages, eq(wikiPages.memberId, wikiHiddenMentions.memberId))
    .where(eq(wikiHiddenMentions.pageId, pageId))
  return rows.map((r) => r.path)
}

/** Pages linking to this one, newest story first; for a person page,
 * without those the member took themselves off. */
async function linkingPages(page: LinkedPage) {
  const targets = [page.path, ...page.oldPaths].map((p) => `wiki:${p}`)
  const hidden = page.memberId
    ? sql`not exists (select 1 from ${wikiHiddenMentions} where ${wikiHiddenMentions.pageId} = ${wikiPages.id} and ${wikiHiddenMentions.memberId} = ${page.memberId})`
    : undefined
  return db
    .selectDistinct({
      id: wikiPages.id,
      path: wikiPages.path,
      category: wikiPages.category,
      title: wikiPages.title,
      happenedOn: wikiPages.happenedOn,
    })
    .from(wikiLinks)
    .innerJoin(wikiPages, eq(wikiPages.id, wikiLinks.pageId))
    .where(and(inArray(wikiLinks.target, targets), hidden))
    .orderBy(
      sql`${wikiPages.happenedOn} desc nulls last`,
      asc(wikiPages.title),
      asc(wikiPages.id)
    )
    .limit(LINKED_FROM_MAX)
}

/** Pictures and album pages on the pages that link here: a person's
 * photos come from the stories they are in. */
async function photosFrom(pages: { id: string; path: string }[]) {
  if (!pages.length) return []
  const rows = await db
    .select({ pageId: wikiLinks.pageId, target: wikiLinks.target })
    .from(wikiLinks)
    .where(
      and(
        inArray(
          wikiLinks.pageId,
          pages.map((p) => p.id)
        ),
        sql`(${wikiLinks.target} like 'file:%' or ${wikiLinks.target} like 'gallery:%')`
      )
    )
  const pathOf = new Map(pages.map((p) => [p.id, p.path]))
  return rows
    .filter((r) => r.target.startsWith("gallery:") || IMAGE.test(r.target))
    .sort(
      (a, b) =>
        pages.findIndex((p) => p.id === a.pageId) -
        pages.findIndex((p) => p.id === b.pageId)
    )
    .slice(0, PHOTOS_MAX)
    .map((r) => {
      const [kind, ...rest] = r.target.split(":")
      const ref = rest.join(":")
      return {
        page: pathOf.get(r.pageId)!,
        url:
          kind === "file"
            ? `/wiki/files/${ref}`
            : `https://gallery.winlab.tw${ref}`,
        stored: kind === "file",
      }
    })
}

/** The actor's own person page, when this page links to it. */
async function myMention(actor: Actor, page: LinkedPage) {
  const [mine] = await db
    .select({ path: wikiPages.path })
    .from(wikiPages)
    .where(eq(wikiPages.memberId, actor.userId))
  if (!mine || mine.path === page.path) return null
  if (!linkedPaths(page.body).includes(mine.path)) return null
  const [hidden] = await db
    .select({ memberId: wikiHiddenMentions.memberId })
    .from(wikiHiddenMentions)
    .where(
      and(
        eq(wikiHiddenMentions.pageId, page.id),
        eq(wikiHiddenMentions.memberId, actor.userId)
      )
    )
  return { person: mine.path, hidden: Boolean(hidden) }
}

/** Everything get_wiki_page tells about a page's links. */
export async function pageLinks(actor: Actor, page: LinkedPage) {
  const [titles, hidden, linkedFrom, member, mine] = await Promise.all([
    titlesFor(page.body),
    hiddenOn(page.id),
    linkingPages(page),
    page.memberId
      ? db
          .select({ id: user.id, name: user.name })
          .from(user)
          .where(eq(user.id, page.memberId))
          .then((rows) => rows[0] ?? null)
      : null,
    myMention(actor, page),
  ])
  return {
    titles,
    hidden,
    member,
    mine,
    linkedFrom: linkedFrom.map((p) => ({
      path: p.path,
      category: p.category,
      title: p.title,
      happenedOn: p.happenedOn,
    })),
    photos: await photosFrom(linkedFrom),
  }
}

export const setMyWikiMention = defineAction({
  name: "set_my_wiki_mention",
  title: "把我從這頁拿掉",
  description:
    "Take the signed-in member off a wiki page that links to their own person page (hidden true), or put them back (hidden false). A hidden page no longer lists on their person page, and on it their name shows without a link; the text itself is unchanged. Only works for the member whose person page it is.",
  kind: "mutation",
  idempotent: true,
  input: z.object({ path: pagePath, hidden: z.boolean() }),
  run: async (actor, { path, hidden }) => {
    const [mine] = await db
      .select({ path: wikiPages.path })
      .from(wikiPages)
      .where(eq(wikiPages.memberId, actor.userId))
    if (!mine) throw new Refusal("你還沒有綁定自己的人物頁")
    const [page] = await db
      .select({ id: wikiPages.id })
      .from(wikiPages)
      .innerJoin(
        wikiLinks,
        and(
          eq(wikiLinks.pageId, wikiPages.id),
          eq(wikiLinks.target, `wiki:${mine.path}`)
        )
      )
      .where(eq(wikiPages.path, path))
    if (!page) throw new Refusal(`${path} 沒有提到你`)
    if (hidden)
      await db
        .insert(wikiHiddenMentions)
        .values({ pageId: page.id, memberId: actor.userId })
        .onConflictDoNothing()
    else
      await db
        .delete(wikiHiddenMentions)
        .where(
          and(
            eq(wikiHiddenMentions.pageId, page.id),
            eq(wikiHiddenMentions.memberId, actor.userId)
          )
        )
    return { path, hidden }
  },
})

/** Event pages by the day they happened, newest first. */
export const listWikiTimeline = defineAction({
  name: "list_wiki_timeline",
  title: "編年史",
  description:
    "The lab's chronicle: wiki event pages (category events) by the day they happened, newest first, with path, title, summary and happenedOn. Read one with get_wiki_page; its linkedFrom and the links in its text lead to the people, places and running jokes involved.",
  kind: "query",
  input: z.object({ limit: z.number().int().min(1).max(500).default(100) }),
  run: async (_actor, { limit }) =>
    db
      .select({
        path: wikiPages.path,
        title: wikiPages.title,
        summary: wikiPages.summary,
        happenedOn: wikiPages.happenedOn,
      })
      .from(wikiPages)
      .where(eq(wikiPages.category, "events"))
      .orderBy(
        sql`${wikiPages.happenedOn} desc nulls last`,
        desc(wikiPages.updatedAt)
      )
      .limit(limit),
})
