import { isStory } from "@/lib/wiki/pages"

// The wiki's writing and naming rules that a program can judge. A save
// that breaks one is refused with what to change, for a person and an
// agent alike; writing/wiki-style explains the rest.

export type Problem = { rule: string; message: string }

/** How each name is written, and the ways people get it wrong. A word
 * joined to a dot, slash, dash, @ or underscore is a host, path or command
 * and keeps its own spelling. */
const nameList: [string, string[]][] = [
  ["WinLab", ["Winlab", "winlab", "WINLAB", "WinLAB"]],
  ["WiseLab", ["Wiselab", "wiselab", "WISELAB"]],
  ["Carrel", ["carrel", "CARREL"]],
  ["prplOS", ["prplos", "PrplOS", "PRPLOS", "prplOs", "PrplOs"]],
  ["prplMesh", ["prplmesh", "PrplMesh", "PRPLMESH"]],
  ["BlueField", ["Bluefield", "bluefield", "BLUEFIELD"]],
  ["Kubernetes", ["kubernetes", "KUBERNETES"]],
  ["GitHub", ["Github", "github", "GITHUB"]],
  ["GitLab", ["Gitlab", "gitlab", "GITLAB"]],
  ["Keycloak", ["KeyCloak", "keycloak", "KEYCLOAK"]],
  ["OpenWrt", ["OpenWRT", "openwrt", "Openwrt", "OPENWRT"]],
  ["TRex", ["Trex", "T-Rex", "T-REX", "trex"]],
  ["O-RAN", ["ORAN", "O-Ran", "o-ran", "Oran"]],
  ["NetBox", ["Netbox", "netbox"]],
  ["Proxmox", ["proxmox", "PROXMOX"]],
  ["Tofino", ["tofino", "TOFINO"]],
]

export const names = nameList.map(([name, wrong]) => ({
  name,
  wrong: new RegExp(`(?<![\\w./@-])(${wrong.join("|")})(?![\\w./@-])`),
}))

/** Replaces every misspelt name with its listed spelling. */
export function fixNames(text: string) {
  let out = text
  for (const { name, wrong } of names)
    out = out.replace(new RegExp(wrong.source, "g"), name)
  return out
}

/** Inserts the space between Chinese and Latin letters or digits. */
export const fixSpacing = (text: string) =>
  text
    .replace(/(\p{Script=Han})([A-Za-z0-9])/gu, "$1 $2")
    .replace(/([A-Za-z0-9])(\p{Script=Han})/gu, "$1 $2")

/** Text that sets a password, a token or a private key: a value right
 * after the key that is not a placeholder (<…>, …, $VAR, {{…}}) or prose,
 * a Kubernetes env value under a *_PASSWORD name, a private key block, or
 * a page naming default credentials. */
const SECRETS = [
  /(?<!NO)(password|passwd|密碼|secret|token|\bpw)[ \t]*[:=：][ \t]*["']?(?![<.$*{\s"'])(?!\p{Script=Han})[^\s"'<>]{4,}/iu,
  /_PASSWORD\b[\s\S]{0,40}?value:\s*["']?(?![<$])[^\s"']{3,}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY/,
  /預設帳密|預設密碼|default password/i,
]

/** Whether a page holds credentials, so it is marked sensitive. */
export const holdsSecret = (body: string) =>
  SECRETS.some((pattern) => pattern.test(body))

/** Path segments that are storage, drafts or tests, never pages. */
const hiddenSegments =
  /^(img|images?|assets?|.*-assets|zz-.*|test|tests|new-page|untitled|draft|files|new)$/

const CJK = "\\p{Script=Han}"
const LATIN = "[A-Za-z0-9]"
const missingSpace = new RegExp(`${CJK}${LATIN}|${LATIN}${CJK}`, "u")

// What is not prose: inline code, link targets, URLs, and tokens joined by
// a dot, slash, @ or underscore (hosts, paths, versions, commands).
const NOT_PROSE =
  /(`[^`]*`|\]\([^)]*\)|<?https?:\/\/[^\s)>]+>?|[\w-]*(?:[./@_][\w-]+)+)/

/** Runs fix on the prose of a Markdown body only: never inside code
 * blocks, indented code, inline code, link targets or URLs. */
export function mapProse(body: string, fix: (text: string) => string) {
  let fence: string | null = null
  return body
    .split("\n")
    .map((line) => {
      const open = line.match(/^\s*(`{3,}|~{3,})/)
      if (open) {
        if (!fence) fence = open[1][0]
        else if (open[1][0] === fence) fence = null
        return line
      }
      if (fence || /^( {4}|\t)/.test(line)) return line
      return line
        .split(NOT_PROSE)
        .map((part, i) => (i % 2 ? part : fix(part)))
        .join("")
    })
    .join("\n")
}

/** Prose only, the rest blanked: code, URLs and link targets are written
 * as they must be. */
export function prose(markdown: string) {
  let fence: string | null = null
  return markdown
    .split("\n")
    .map((line) => {
      const open = line.match(/^\s*(`{3,}|~{3,})/)
      if (open) {
        if (!fence) fence = open[1][0]
        else if (open[1][0] === fence) fence = null
        return ""
      }
      if (fence || /^( {4}|\t)/.test(line)) return ""
      return line
        .split(NOT_PROSE)
        .map((part, i) => (i % 2 ? " " : part))
        .join("")
    })
    .join("\n")
}

function nameProblems(where: string, text: string): Problem[] {
  const problems: Problem[] = []
  for (const { name, wrong } of names) {
    const hit = text.match(wrong)
    if (hit)
      problems.push({
        rule: "name-case",
        message: `${where}的「${hit[0]}」要寫成「${name}」`,
      })
  }
  return problems
}

function spaceProblems(where: string, text: string): Problem[] {
  const lines = text.split("\n").filter((line) => missingSpace.test(line))
  if (!lines.length) return []
  const hit = lines[0].match(missingSpace)![0]
  return [
    {
      rule: "cjk-space",
      message: `${where}有 ${lines.length} 行中英文或數字之間少了空格，例如「${hit}」要寫成「${hit[0]} ${hit.slice(1)}」`,
    },
  ]
}

export function pathProblems(path: string): Problem[] {
  const problems: Problem[] = []
  for (const segment of path.split("/")) {
    if (hiddenSegments.test(segment))
      problems.push({
        rule: "path-hidden",
        message: `網址的「${segment}」是圖片、草稿或測試用的資料夾，不能當頁面；圖片用附件，草稿不發布`,
      })
    else if (/^\d+[-.]/.test(segment))
      problems.push({
        rule: "path-number",
        message: `網址的「${segment}」不加編號，順序在目錄排`,
      })
    else if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(segment))
      problems.push({
        rule: "path-case",
        message: `網址的「${segment}」只能用小寫英文、數字與連字號，例如「${segment
          .toLowerCase()
          .replace(/[_\s]+/g, "-")
          .replace(/[^a-z0-9-]/g, "")}」`,
      })
  }
  return problems
}

/** Length as a reader decodes it: each Chinese character is 1, each Latin
 * word or number is 1. */
export const units = (text: string) =>
  (text.match(/\p{Script=Han}|[A-Za-z0-9][\w.+-]*/gu) ?? []).length

export function titleProblems(title: string): Problem[] {
  const problems: Problem[] = []
  if (/^\d+(-\d+)*\.\s*/.test(title))
    problems.push({
      rule: "title-number",
      message: `標題不加編號「${title.match(/^\d+(-\d+)*\./)![0]}」，順序在目錄排`,
    })
  if (!new RegExp(CJK, "u").test(title))
    problems.push({
      rule: "title-language",
      message: "標題用繁體中文的名詞片語，專有名詞保留原文，例如「P4 入門」",
    })
  const length = units(title)
  if (length > 20)
    problems.push({
      rule: "title-length",
      message: `標題 ${length} 字，最多 20 字(英文 1 個字算 1)；版本、年份與細節寫進摘要`,
    })
  if (/[()（）]/.test(title))
    problems.push({
      rule: "title-parens",
      message: "標題不加括號補充，括號裡的內容寫進摘要",
    })
  return [
    ...problems,
    ...nameProblems("標題", title),
    ...spaceProblems("標題", title),
  ]
}

/** The fixed skeleton: fields on top, then the text, then 相關頁面 and 來源. */
export function skeletonProblems(page: {
  summary: string
  body: string
}): Problem[] {
  const problems: Problem[] = []
  if (!page.summary.trim())
    problems.push({
      rule: "summary",
      message: "缺一句話摘要：這頁回答什麼問題、給誰看",
    })
  const headings = [...page.body.matchAll(/^##\s+(.+?)\s*$/gm)].map((m) =>
    m[1].trim()
  )
  if (/^#\s/m.test(prose(page.body)))
    problems.push({
      rule: "no-h1",
      message: "內文不放一級標題 #，頁面標題已經在頁首；段落從 ## 開始",
    })
  for (const name of ["相關頁面", "來源"])
    if (!headings.includes(name))
      problems.push({
        rule: "skeleton",
        message: `最後要有「## ${name}」段落${name === "來源" ? "：事實從哪裡來(repo、文件、實測日期)" : "：列出 1 到 5 個相關的 wiki 頁"}`,
      })
  if (page.body.replace(/\s/g, "").length < 200)
    problems.push({
      rule: "stub",
      message: "內容不到 200 字；分類本身就是資料夾，不需要空的索引頁",
    })
  return problems
}

/** Every rule a page breaks; an empty list means it may be saved. */
export function lintPage(page: {
  path: string
  category: string
  title: string
  summary: string
  body: string
}): Problem[] {
  const text = prose(page.body)
  const story = isStory(page.category)
  return [
    ...pathProblems(page.path),
    // A person is named as they are called, in any script; a story page
    // is as long as the story, and links do the work of 相關頁面.
    ...titleProblems(page.title).filter(
      (p) =>
        !story || (p.rule !== "title-language" && p.rule !== "title-parens")
    ),
    ...nameProblems("摘要", page.summary),
    ...nameProblems("內文", text),
    ...spaceProblems("內文", text),
    ...(story ? storyProblems(page) : skeletonProblems(page)),
  ]
}

/** A story page sits under its category's folder and has a body. */
function storyProblems(page: {
  path: string
  category: string
  body: string
}): Problem[] {
  const problems: Problem[] = []
  if (!page.path.startsWith(`${page.category}/`))
    problems.push({
      rule: "story-path",
      message: `網址要放在「${page.category}/」底下，例如「${page.category}/${page.path.split("/").pop()}」`,
    })
  if (/^#\s/m.test(prose(page.body)))
    problems.push({
      rule: "no-h1",
      message: "內文不放一級標題 #，頁面標題已經在頁首；段落從 ## 開始",
    })
  if (!page.body.trim()) problems.push({ rule: "empty", message: "內容是空的" })
  return problems
}
