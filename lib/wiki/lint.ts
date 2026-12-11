// The wiki's writing and naming rules that a program can judge. A save
// that breaks one is refused with what to change, for a person and an
// agent alike; writing/wiki-style explains the rest.

export type Problem = { rule: string; message: string }

/** How each name is written, and the ways people get it wrong. */
export const names: { name: string; wrong: RegExp }[] = [
  { name: "WinLab", wrong: /\b(Winlab|winlab|WINLAB|WinLAB)\b/ },
  { name: "WiseLab", wrong: /\b(Wiselab|wiselab|WISELAB)\b/ },
  { name: "Carrel", wrong: /\b(carrel|CARREL)\b/ },
  { name: "prplOS", wrong: /\b(prplos|PrplOS|PRPLOS|prplOs|PrplOs)\b/ },
  { name: "prplMesh", wrong: /\b(prplmesh|PrplMesh|PRPLMESH)\b/ },
  { name: "BlueField", wrong: /\b(Bluefield|bluefield|BLUEFIELD)\b/ },
  { name: "Kubernetes", wrong: /\b(kubernetes|KUBERNETES)\b/ },
  { name: "GitHub", wrong: /\b(Github|github|GITHUB)\b/ },
  { name: "GitLab", wrong: /\b(Gitlab|gitlab|GITLAB)\b/ },
  { name: "Keycloak", wrong: /\b(KeyCloak|keycloak|KEYCLOAK)\b/ },
  { name: "OpenWrt", wrong: /\b(OpenWRT|openwrt|Openwrt|OPENWRT)\b/ },
  { name: "TRex", wrong: /\b(Trex|T-Rex|T-REX|trex)\b/ },
  { name: "O-RAN", wrong: /\b(ORAN|O-Ran|o-ran|Oran)\b/ },
  { name: "NetBox", wrong: /\b(Netbox|netbox)\b/ },
  { name: "Proxmox", wrong: /\b(proxmox|PROXMOX)\b/ },
  { name: "Tofino", wrong: /\b(tofino|TOFINO)\b/ },
  {
    name: "Claude Code",
    wrong: /\b(claude code|Claude code|claude-code CLI)\b/,
  },
  { name: "Docker", wrong: /\b(docker)\b(?![-./:])/ },
]

/** Path segments that are storage, drafts or tests, never pages. */
const hiddenSegments =
  /^(img|images?|assets?|.*-assets|zz-.*|test|tests|new-page|untitled|draft)$/

const CJK = "\\p{Script=Han}"
const LATIN = "[A-Za-z0-9]"
const missingSpace = new RegExp(`${CJK}${LATIN}|${LATIN}${CJK}`, "u")

/** Prose only: code, URLs and link targets are written as they must be. */
export function prose(markdown: string) {
  return markdown
    .replace(/^(```|~~~)[\s\S]*?^\1/gm, "")
    .replace(/`[^`\n]*`/g, "")
    .replace(/\]\([^)]*\)/g, "]")
    .replace(/<?https?:\/\/[^\s)>]+>?/g, "")
    .replace(/(^|\s)[\w.-]+\/[\w./-]+/g, "$1")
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
  if (prose(page.body).replace(/\s/g, "").length < 200)
    problems.push({
      rule: "stub",
      message: "內容不到 200 字；分類本身就是資料夾，不需要空的索引頁",
    })
  return problems
}

/** Every rule a page breaks; an empty list means it may be saved. */
export function lintPage(page: {
  path: string
  title: string
  summary: string
  body: string
}): Problem[] {
  const text = prose(page.body)
  return [
    ...pathProblems(page.path),
    ...titleProblems(page.title),
    ...nameProblems("摘要", page.summary),
    ...nameProblems("內文", text),
    ...spaceProblems("內文", text),
    ...skeletonProblems(page),
  ]
}
