import { pagePath } from "@/lib/wiki/pages"

// Links in a wiki page's text, read on save so each page knows what links
// to it. A target is one string with a prefix saying where it lives:
//   wiki:people/cindy          another wiki page ([[people/cindy]] or /wiki/…)
//   file:cake.jpg              a picture stored with the wiki
//   gallery:/albums/2026-xmas  a page of the lab's photo album
//   github:owner/repo#12       a GitHub pull request or issue
//   github:owner/repo@c1ec61c  a GitHub commit (first 7 of the hash)
//   gitlab:group/proj!12       a GitLab merge request (#12 an issue, @ a commit)
// Only the reference is kept, never a copy of what it points at. No
// database here, so it is easy to test.

const GITLAB_HOST = "gitlab.winlab.tw"
const GALLERY_HOST = "gallery.winlab.tw"
/** More targets than this on one page are dropped: a page, not a dump. */
export const MAX_TARGETS = 300

/** [[path]] or [[path|label]]. */
const WIKI_LINK = /\[\[([^[\]|\n]+?)(?:\|([^[\]\n]+?))?\]\]/g
/** A Markdown link to a wiki page: [label](/wiki/path). */
const MD_WIKI_LINK = /\[([^[\]\n]*)\]\(\/wiki\/([^)\s?#]+)\)/g
/** A URL, ending at a space, a bracket or full-width punctuation. */
const URL_TEXT = /https?:\/\/[^\s<>()[\]，。、；：！？）」』】〉》…]+/g
const SHA = /^[0-9a-f]{7,40}$/i
const FENCE = /^\s{0,3}(`{3,}|~{3,})/
const INLINE_CODE = /(`+)[\s\S]*?\1/g

/** Runs fn over the text outside fenced and inline code, keeping the code. */
function mapOutsideCode(body: string, fn: (text: string) => string) {
  let fence: string | null = null
  return body
    .split("\n")
    .map((line) => {
      const open = line.match(FENCE)
      if (open) {
        if (!fence) fence = open[1][0]
        else if (open[1][0] === fence) fence = null
        return line
      }
      if (fence) return line
      let out = ""
      let last = 0
      for (const code of line.matchAll(INLINE_CODE)) {
        out += fn(line.slice(last, code.index)) + code[0]
        last = code.index + code[0].length
      }
      return out + fn(line.slice(last))
    })
    .join("\n")
}

/** A wiki path as written in a link, or null when it is not one. */
export function wikiPath(raw: string): string | null {
  let path = raw.trim().replace(/^\/+(wiki\/)?|\/+$/g, "")
  try {
    path = decodeURIComponent(path)
  } catch {
    return null
  }
  return pagePath.safeParse(path).success ? path : null
}

/** The target a URL points at, or null for a URL we do not track. */
export function urlTarget(raw: string): string | null {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return null
  }
  const parts = url.pathname.split("/").filter(Boolean)
  const host = url.hostname.toLowerCase()
  if (host === "github.com" || host === "www.github.com") {
    const [owner, repo, kind, id] = parts
    if (!owner || !repo || !id) return null
    const name = `${owner}/${repo}`.toLowerCase()
    // A commit inside a pull request (/pull/12/commits/<sha>) is the commit.
    const sha = kind === "pull" && parts[4] === "commits" ? parts[5] : id
    if ((kind === "commit" || sha !== id) && SHA.test(sha ?? ""))
      return `github:${name}@${sha.slice(0, 7).toLowerCase()}`
    if ((kind === "pull" || kind === "issues") && /^\d+$/.test(id))
      return `github:${name}#${id}`
    return null
  }
  if (host === GITLAB_HOST) {
    const dash = parts.indexOf("-")
    if (dash < 1) return null
    const project = parts.slice(0, dash).join("/").toLowerCase()
    const [kind, id] = parts.slice(dash + 1)
    if (kind === "merge_requests" && /^\d+$/.test(id ?? ""))
      return `gitlab:${project}!${id}`
    if (kind === "issues" && /^\d+$/.test(id ?? ""))
      return `gitlab:${project}#${id}`
    if (kind === "commit" && SHA.test(id ?? ""))
      return `gitlab:${project}@${id.slice(0, 7).toLowerCase()}`
    return null
  }
  if (host === GALLERY_HOST && parts.length)
    return `gallery:/${parts.join("/")}`
  return null
}

/** A link to this site's /wiki/…: a page, a stored file, or nothing. */
function siteTarget(path: string): string | null {
  if (path.startsWith("files/")) {
    const name = path.slice("files/".length)
    return /^[a-z0-9-]+\.[a-z]+$/.test(name) ? `file:${name}` : null
  }
  if (path === "new" || path.startsWith("new/")) return null
  const page = wikiPath(path)
  return page && `wiki:${page}`
}

/** Every target a page's text links to, each once, in the order written. */
export function parseLinks(body: string): string[] {
  const found = new Set<string>()
  const add = (target: string | null) => {
    if (target && found.size < MAX_TARGETS) found.add(target)
  }
  mapOutsideCode(body, (text) => {
    for (const m of text.matchAll(WIKI_LINK)) {
      const path = wikiPath(m[1])
      add(path && `wiki:${path}`)
    }
    for (const m of text.matchAll(/\]\(\/wiki\/([^)\s?#]+)\)/g))
      add(siteTarget(m[1]))
    for (const m of text.matchAll(URL_TEXT)) {
      const site = m[0].match(/^https?:\/\/portal\.winlab\.tw\/wiki\/(.+)$/)
      add(site ? siteTarget(site[1]) : urlTarget(m[0]))
    }
    return text
  })
  return [...found]
}

/** The wiki paths a page's text links to, for looking up their titles. */
export const linkedPaths = (body: string) =>
  parseLinks(body)
    .filter((t) => t.startsWith("wiki:"))
    .map((t) => t.slice("wiki:".length))

const escapeLabel = (text: string) => text.replace(/([[\]\\])/g, "\\$1")
const lastSegment = (path: string) => path.split("/").pop() ?? path

/**
 * The page's text with [[links]] as Markdown links, ready to render:
 * a page that exists gets its title as the label unless one is written,
 * a missing page links to creating it (/wiki/new?path=…), and a link to a
 * person who took themselves off this page shows as their name only.
 */
export function renderLinks(
  body: string,
  titles: ReadonlyMap<string, string>,
  hidden: ReadonlySet<string> = new Set()
): string {
  return mapOutsideCode(body, (text) =>
    text
      .replace(WIKI_LINK, (whole, raw: string, label?: string) => {
        const path = wikiPath(raw)
        if (!path) return whole
        const title = titles.get(path)
        const shown = escapeLabel((label ?? title ?? lastSegment(path)).trim())
        if (hidden.has(path)) return shown
        return title !== undefined
          ? `[${shown}](/wiki/${path})`
          : `[${shown}](/wiki/new?path=${encodeURIComponent(path)})`
      })
      .replace(MD_WIKI_LINK, (whole, label: string, raw: string) => {
        const path = wikiPath(raw)
        return path && hidden.has(path) ? label : whole
      })
  )
}
