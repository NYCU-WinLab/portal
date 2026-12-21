import { spawn, spawnSync } from "node:child_process"

import { unzipSync, type UnzipFileInfo } from "fflate"

// The words inside a cloud file, for search (issue 785). Runs only in the text
// worker (scripts/text-worker.ts), which has a time and memory limit: these
// are member files, and a hostile one can make a parser spin or balloon.
// Nothing here logs: errors carry a code, never a piece of the file.

export type TextKind = "pdf" | "docx" | "pptx" | "text"

/** What the indexer reads, by the file's name; null for anything else. */
export function textKindOf(name: string): TextKind | null {
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase()
  if (!ext) return null
  if (ext === "pdf" || ext === "docx" || ext === "pptx") return ext
  return TEXT_EXTENSIONS.has(ext) ? "text" : null
}

const TEXT_EXTENSIONS = new Set([
  "txt",
  "md",
  "markdown",
  "csv",
  "tsv",
  "json",
  "log",
  "tex",
  "bib",
  "yaml",
  "yml",
])

/** The same choice as textKindOf, as a Postgres regex on lower(name). */
export const TEXT_NAME_PATTERN = `\\.(pdf|docx|pptx|${[...TEXT_EXTENSIONS].join("|")})$`

/** Text kept per file; a long thesis is about 300k characters. */
export const MAX_TEXT_CHARS = 300_000
/** What an Office file may unpack to: its XML is far smaller than this. */
const MAX_UNPACKED_BYTES = 200 * 1024 * 1024

const CJK =
  "\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Hangul}\\u3000-\\u303f\\uff00-\\uffef"

/**
 * One form for stored text and for what is searched: no control characters
 * (Postgres text takes no NUL), no space or line break between two Chinese
 * characters (a PDF breaks lines and an Office file splits runs in the middle
 * of a word), and every other run of spaces and line breaks one space, so a
 * phrase is found across a line break.
 */
export function normalizeText(text: string) {
  return text
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f\ufffd]/g, " ")
    .replace(new RegExp(`([${CJK}])\\s+(?=[${CJK}])`, "gu"), "$1")
    .replace(/\s+/g, " ")
    .trim()
}

const entities: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
}

const decode = (xml: string) =>
  xml.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (whole, name: string) => {
    if (name[0] === "#") {
      const code =
        name[1] === "x" || name[1] === "X"
          ? parseInt(name.slice(2), 16)
          : parseInt(name.slice(1), 10)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : " "
    }
    return entities[name] ?? whole
  })

/** The text of one Office XML part: runs of a paragraph joined as they are,
 * paragraphs on lines of their own. */
function xmlText(xml: string, run: "w:t" | "a:t", paragraph: "w:p" | "a:p") {
  const lines: string[] = []
  const prefix = run.slice(0, 2)
  // A run's text, or a tab or line break inside the paragraph (a space).
  const pieces = new RegExp(
    `<${run}(?:\\s[^>]*)?>([^<]*)</${run}>|<${prefix}(?:tab|br)\\b[^>]*/>`,
    "g"
  )
  for (const part of xml.split(`</${paragraph}>`)) {
    let line = ""
    for (const match of part.matchAll(pieces)) line += match[1] ?? " "
    if (line.trim()) lines.push(decode(line))
  }
  return lines.join("\n")
}

const slideNumber = (name: string) =>
  Number(/slide(\d+)\.xml$/.exec(name)?.[1] ?? 0)

function unzipParts(data: Uint8Array, wanted: (name: string) => boolean) {
  let total = 0
  return unzipSync(data, {
    filter: (file: UnzipFileInfo) => {
      if (!wanted(file.name)) return false
      // The sizes a zip declares can lie; the worker's heap limit holds then.
      total += file.originalSize
      if (total > MAX_UNPACKED_BYTES) throw new Error("unpacked_too_large")
      return true
    },
  })
}

function officeText(data: Uint8Array, kind: "docx" | "pptx") {
  const files = unzipParts(data, (name) =>
    kind === "docx"
      ? /^word\/(document|footnotes|endnotes)\.xml$/.test(name)
      : /^ppt\/(slides\/slide|notesSlides\/notesSlide)\d+\.xml$/.test(name)
  )
  const names = Object.keys(files).sort((a, b) =>
    kind === "pptx"
      ? Number(a.includes("notes")) - Number(b.includes("notes")) ||
        slideNumber(a) - slideNumber(b)
      : a === "word/document.xml"
        ? -1
        : b === "word/document.xml"
          ? 1
          : a.localeCompare(b)
  )
  const text = new TextDecoder()
  return names
    .map((name) =>
      kind === "docx"
        ? xmlText(text.decode(files[name]), "w:t", "w:p")
        : xmlText(text.decode(files[name]), "a:t", "a:p")
    )
    .join("\n")
}

/** Address space the pdftotext child may use (issue 797). The worker's
 * --max-old-space-size covers only Node's heap, not this child. */
export const PDFTOTEXT_ADDRESS_LIMIT_BYTES = 1024 * 1024 * 1024

let prlimitFound: boolean | undefined
const hasPrlimit = () =>
  (prlimitFound ??= !spawnSync("prlimit", ["--version"], { stdio: "ignore" })
    .error)

/** pdftotext (poppler) reads the PDF from stdin; with poppler-data it maps
 * Chinese fonts that carry no Unicode table. It runs under `prlimit --as`, so
 * a hit limit is a non-zero exit like any other failure; where prlimit is
 * absent (the sandbox) it runs bare. */
function pdfText(data: Uint8Array, limitBytes: number) {
  return new Promise<string>((resolve, reject) => {
    const args = ["-q", "-enc", "UTF-8", "-", "-"]
    const child = hasPrlimit()
      ? spawn("prlimit", [`--as=${limitBytes}`, "pdftotext", ...args], {
          stdio: ["pipe", "pipe", "ignore"],
        })
      : spawn("pdftotext", args, { stdio: ["pipe", "pipe", "ignore"] })
    const out: Buffer[] = []
    let size = 0
    child.stdout.on("data", (chunk: Buffer) => {
      // Far past what is kept; the rest is not needed.
      if (size > MAX_TEXT_CHARS * 4) return
      size += chunk.length
      out.push(chunk)
    })
    child.on("error", () => reject(new Error("pdftotext_missing")))
    child.on("close", (code) =>
      code === 0 || size > 0
        ? resolve(Buffer.concat(out).toString("utf8"))
        : reject(new Error(`pdftotext_${code}`))
    )
    child.stdin.on("error", () => {})
    child.stdin.end(data)
  })
}

function plainText(data: Uint8Array) {
  // UTF-8 only; a file in another encoding reads as no text.
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(data)
  } catch {
    return ""
  }
}

export type Extracted = { state: "indexed" | "no_text"; text: string }

export async function extractText(
  kind: TextKind,
  data: Uint8Array,
  pdfLimitBytes = PDFTOTEXT_ADDRESS_LIMIT_BYTES
): Promise<Extracted> {
  const raw =
    kind === "pdf"
      ? await pdfText(data, pdfLimitBytes)
      : kind === "text"
        ? plainText(data)
        : officeText(data, kind)
  const text = normalizeText(raw).slice(0, MAX_TEXT_CHARS)
  // A scan has page breaks and nothing else.
  return /[\p{L}\p{N}]/u.test(text)
    ? { state: "indexed", text }
    : { state: "no_text", text: "" }
}
