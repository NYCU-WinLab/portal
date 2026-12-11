import { z } from "zod"

// What a wiki page is apart from its storage: its fields, outline and
// sections, search scores and snippets. No database here, so it is easy to
// test.

/** The wiki's categories, in the order a member meets them. */
export const categories = [
  { key: "start", label: "新成員入門" },
  { key: "life", label: "日常" },
  { key: "writing", label: "寫作與簡報" },
  { key: "research", label: "研究與設備" },
  { key: "projects", label: "計畫" },
  { key: "infra", label: "機房與 Carrel" },
  { key: "graduation", label: "畢業" },
  { key: "tools", label: "好東西" },
  { key: "people", label: "人物" },
  { key: "events", label: "事件" },
  { key: "places", label: "地點" },
  { key: "lore", label: "梗" },
] as const
export type Category = (typeof categories)[number]["key"]
export const categoryKeys = categories.map((c) => c.key) as [
  Category,
  ...Category[],
]
export const categoryLabel = (key: string) =>
  categories.find((c) => c.key === key)?.label ?? key

/** The lab's own story: who, what happened, where, and its running jokes.
 * These pages link to one another, never go stale and skip the document
 * skeleton; they stay out of the topics MCP instructions list. */
export const storyCategories: readonly string[] = [
  "people",
  "events",
  "places",
  "lore",
]
export const isStory = (category: string) => storyCategories.includes(category)

/** Whether a page should be checked again: a document past its verified
 * date; never a story page. */
export const pageStale = (page: {
  category: string
  verifiedAt: string | null
}) => !isStory(page.category) && isStale(page.verifiedAt)

/** A page whose verified date is older than this is reported as stale. */
export const STALE_AFTER_DAYS = 180

/** A page path: segments of letters (any script), digits, dot, dash and
 * underscore, joined by slashes. */
export const pagePath = z
  .string()
  .trim()
  .min(1)
  .max(300)
  .regex(
    /^[\p{L}\p{N}][\p{L}\p{N}._-]*(\/[\p{L}\p{N}][\p{L}\p{N}._-]*)*$/u,
    "路徑只能用字母、數字、點、連字號與底線，以斜線分層"
  )

export type Heading = { level: number; text: string; slug: string }

/** A heading's anchor: lowercase, spaces to dashes, punctuation dropped. */
export function slugify(text: string) {
  return (
    text
      .toLowerCase()
      .replace(/[`*_~[\]()]/g, "")
      .replace(/[^\p{L}\p{N}\s-]/gu, "")
      .trim()
      .replace(/\s+/g, "-") || "section"
  )
}

type Line = { text: string; heading?: Heading }

/** Each line, with its heading when it is an ATX heading outside code. */
function scan(body: string): Line[] {
  const lines: Line[] = []
  const seen = new Map<string, number>()
  let fence: string | null = null
  for (const text of body.split("\n")) {
    const open = text.match(/^\s{0,3}(`{3,}|~{3,})/)
    if (open) {
      if (!fence) fence = open[1][0]
      else if (open[1][0] === fence) fence = null
      lines.push({ text })
      continue
    }
    const match = !fence && text.match(/^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/)
    if (!match) {
      lines.push({ text })
      continue
    }
    const title = match[2].trim()
    let slug = slugify(title)
    const count = seen.get(slug) ?? 0
    seen.set(slug, count + 1)
    if (count) slug = `${slug}-${count}`
    lines.push({ text, heading: { level: match[1].length, text: title, slug } })
  }
  return lines
}

export function outline(body: string): Heading[] {
  return scan(body).flatMap((line) => (line.heading ? [line.heading] : []))
}

/** One section: its heading and everything up to the next heading of the
 * same or a higher level. Found by slug or by heading text. */
export function section(body: string, name: string): string | null {
  const lines = scan(body)
  const wanted = name.trim().replace(/^#+\s*/, "")
  const start = lines.findIndex(
    (line) =>
      line.heading &&
      (line.heading.slug === wanted ||
        line.heading.slug === slugify(wanted) ||
        line.heading.text.toLowerCase() === wanted.toLowerCase())
  )
  if (start < 0) return null
  const level = lines[start].heading!.level
  let end = start + 1
  while (end < lines.length) {
    const heading = lines[end].heading
    if (heading && heading.level <= level) break
    end++
  }
  return lines
    .slice(start, end)
    .map((line) => line.text)
    .join("\n")
    .trim()
}

/** Whether a page is past its verified date, or was never verified. */
export function isStale(verified: string | null, today = new Date()) {
  if (!verified) return true
  const age = (today.getTime() - new Date(verified).getTime()) / 86_400_000
  return age > STALE_AFTER_DAYS
}

/** Search words: quoted phrases stay whole, the rest splits on spaces. */
export function searchTerms(query: string): string[] {
  const terms: string[] = []
  for (const match of query.matchAll(/"([^"]+)"|(\S+)/g)) {
    const term = (match[1] ?? match[2]).trim().toLowerCase()
    if (term && !terms.includes(term)) terms.push(term)
  }
  return terms.slice(0, 10)
}

const count = (text: string, term: string) => {
  let n = 0
  for (
    let at = text.indexOf(term);
    at >= 0;
    at = text.indexOf(term, at + term.length)
  )
    n++
  return n
}

// Words a question carries that say nothing about its subject.
const filler =
  /請問|怎麼|如何|什麼|甚麼|哪裡|哪個|哪些|為什麼|有沒有|是否|可以|需要|一下|要去|嗎|呢|吧|的|了|要|在|是|和|與|跟|我|你/g

/** Looser terms for a question that matched nothing whole: each run of
 * Chinese split into overlapping pairs of characters (a four-character
 * phrase gives its three two-character pairs), filler words dropped, other
 * words kept. */
export function looseTerms(terms: string[]): string[] {
  const out = new Set<string>()
  for (const term of terms)
    for (const part of term.replace(filler, " ").split(/\s+/)) {
      for (const run of part.match(/\p{Script=Han}+|[^\p{Script=Han}]+/gu) ??
        []) {
        if (!/\p{Script=Han}/u.test(run)) {
          if (run.length >= 2) out.add(run)
        } else if (run.length <= 2) out.add(run)
        else
          for (let i = 0; i + 2 <= run.length; i++) out.add(run.slice(i, i + 2))
      }
    }
  return [...out]
}

/** Relevance of a page to the terms: title hits weigh most, then summary
 * and aliases, then each hit in the body. */
export function score(
  page: { title: string; summary: string; aliases: string[]; body: string },
  terms: string[]
) {
  const title = page.title.toLowerCase()
  const summary = `${page.summary} ${page.aliases.join(" ")}`.toLowerCase()
  const body = page.body.toLowerCase()
  let total = 0
  for (const term of terms)
    total +=
      (title.includes(term) ? 20 : 0) +
      (summary.includes(term) ? 8 : 0) +
      Math.min(count(body, term), 10)
  return total
}

/** The heading the first hit sits under, so a result can link to it. */
export function hitSection(body: string, terms: string[]): Heading | null {
  let current: Heading | null = null
  for (const line of scan(body)) {
    if (line.heading) current = line.heading
    const text = line.text.toLowerCase()
    if (terms.some((t) => text.includes(t))) return current
  }
  return null
}

/** About 200 characters of body around the first hit, hits in **bold**. */
export function snippet(body: string, terms: string[], width = 200) {
  const flat = body
    .replace(/^\s{0,3}(#{1,6}|[-*+]|\d+\.|>)\s+/gm, "")
    .replace(/[*_`]|^-{3,}$/gm, "")
    .replace(/\s+/g, " ")
    .trim()
  const lower = flat.toLowerCase()
  const hits = terms.map((t) => lower.indexOf(t)).filter((i) => i >= 0)
  const first = hits.length ? Math.min(...hits) : 0
  const start = Math.max(0, first - width / 3)
  let text = flat.slice(start, start + width)
  if (start > 0) text = `…${text}`
  if (start + width < flat.length) text = `${text}…`
  for (const term of terms) {
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    text = text.replace(new RegExp(escaped, "gi"), (hit) => `**${hit}**`)
  }
  return text
}
