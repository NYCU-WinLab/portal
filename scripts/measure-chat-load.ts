// Measures how fast chat loads (issue 572, step 1), so tuning follows numbers.
//
//   PORTAL_BASE_URL=https://portal.winlab.tw \
//   PORTAL_SESSION_COOKIE='<cookie name>=<value>' \
//   bun run measure:chat [--runs 20] [--browsers chromium,webkit]
//
// Sign in as a member who is NOT the uploader of the image. The cookie and
// the base URL come from the environment and are never printed. Run it from
// the lab network and from outside by changing PORTAL_BASE_URL.
//
// Optional: PORTAL_CHAT_ID (a conversation id) and PORTAL_ATTACHMENT_ID (an
// image attachment id in it). Without them the script takes the first
// conversation in /chat and the first thumbnail in it.
//
// Each metric is split into server (the Server-Timing header, else TTFB),
// network (transfer time minus server) and client (the rest). It also
// reports whether the tab still loads 3 s after the load event.
import { chromium, webkit, type BrowserType, type Page } from "playwright"

const SETTLE_MS = 3000

type Split = { total: number; server: number; network: number; client: number }
type Sample = Split & { serverSource: "server-timing" | "ttfb" }

function arg(name: string, fallback: string) {
  const i = process.argv.indexOf(`--${name}`)
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback
}

const base = (process.env.PORTAL_BASE_URL ?? "").replace(/\/+$/, "")
const cookie = process.env.PORTAL_SESSION_COOKIE ?? ""
if (!base || !cookie.includes("=")) {
  console.error(
    "Set PORTAL_BASE_URL and PORTAL_SESSION_COOKIE ('name=value'). See the header of this file."
  )
  process.exit(1)
}
const runs = Math.max(1, Number(arg("runs", "20")) || 20)
const browserNames = arg("browsers", "chromium,webkit").split(",")
const types: Record<string, BrowserType> = { chromium, webkit }

export function percentile(values: number[], p: number) {
  if (values.length === 0) return NaN
  const sorted = [...values].sort((a, b) => a - b)
  const rank = Math.ceil((p / 100) * sorted.length) - 1
  return sorted[Math.min(sorted.length - 1, Math.max(0, rank))]
}

function serverMs(header: string | undefined) {
  if (!header) return null
  let sum = 0
  let found = false
  for (const part of header.split(",")) {
    const dur = /dur=([0-9.]+)/.exec(part)
    if (dur) {
      sum += Number(dur[1])
      found = true
    }
  }
  return found ? sum : null
}

// Navigation or resource entry -> split. Times are ms from the entry start.
function split(
  e: {
    startTime: number
    requestStart: number
    responseStart: number
    responseEnd: number
  },
  header: string | undefined,
  end: number
): Sample {
  const ttfb = e.responseStart - e.requestStart
  const fromHeader = serverMs(header)
  const server = Math.min(fromHeader ?? ttfb, e.responseEnd - e.requestStart)
  const transfer = e.responseEnd - e.requestStart
  return {
    total: end - e.startTime,
    server,
    network: Math.max(0, transfer - server),
    client: Math.max(0, end - e.startTime - transfer),
    serverSource: fromHeader === null ? "ttfb" : "server-timing",
  }
}

async function navigation(page: Page, path: string) {
  const response = await page.goto(base + path, { waitUntil: "load" })
  const loadedAt = Date.now()
  const timing = await page.evaluate(() => {
    const n = performance.getEntriesByType("navigation")[0] as
      PerformanceNavigationTiming | undefined
    return n
      ? {
          startTime: n.startTime,
          requestStart: n.requestStart,
          responseStart: n.responseStart,
          responseEnd: n.responseEnd,
          loadEventEnd: n.loadEventEnd,
        }
      : null
  })
  if (!response || !timing) throw new Error(`no navigation entry for ${path}`)
  const sample = split(
    timing,
    (await response.allHeaders())["server-timing"],
    timing.loadEventEnd || timing.responseEnd
  )
  return { sample, loadedAt }
}

// Stuck = still loading 3 s after load. Chromium: readyState plus requests
// still pending that are not the live-update stream. Other engines: readyState.
async function stillLoading(page: Page, pending: Set<string>) {
  await page.waitForTimeout(SETTLE_MS)
  const state = await page.evaluate(() => document.readyState)
  const open = [...pending].filter((u) => !u.includes("/api/events"))
  return state !== "complete" || open.length > 0
}

async function fileTiming(page: Page, path: string): Promise<Sample> {
  // Fetch inside the page so Resource Timing sees it like an <img> would.
  const result = await page.evaluate(async (url) => {
    const start = performance.now()
    const res = await fetch(url, { credentials: "include" })
    await res.arrayBuffer()
    const end = performance.now()
    const entry = performance
      .getEntriesByName(new URL(url, location.href).href)
      .pop() as PerformanceResourceTiming | undefined
    return {
      header: res.headers.get("server-timing") ?? undefined,
      status: res.status,
      end,
      start,
      entry: entry
        ? {
            startTime: entry.startTime,
            requestStart: entry.requestStart || entry.startTime,
            responseStart: entry.responseStart,
            responseEnd: entry.responseEnd,
          }
        : null,
    }
  }, base + path)
  if (result.status >= 400) throw new Error(`${path} answered ${result.status}`)
  const entry = result.entry ?? {
    startTime: result.start,
    requestStart: result.start,
    responseStart: result.start,
    responseEnd: result.end,
  }
  return split(entry, result.header, result.end)
}

type Metric = "chat" | "conversation" | "thumb" | "large"
const metrics: Metric[] = ["chat", "conversation", "thumb", "large"]

async function discover(page: Page) {
  let chatId = process.env.PORTAL_CHAT_ID
  let fileId = process.env.PORTAL_ATTACHMENT_ID
  if (!chatId) {
    await page.goto(base + "/chat", { waitUntil: "load" })
    chatId = await page.evaluate(() => {
      for (const a of document.querySelectorAll<HTMLAnchorElement>(
        "a[href^='/chat/']"
      )) {
        const m = /^\/chat\/([0-9a-f-]{36})(?:[/?#]|$)/.exec(
          a.getAttribute("href") ?? ""
        )
        if (m) return m[1]
      }
      return undefined
    })
  }
  if (!chatId) throw new Error("no conversation found; set PORTAL_CHAT_ID")
  if (!fileId) {
    await page.goto(`${base}/chat/${chatId}`, { waitUntil: "load" })
    await page.waitForTimeout(1000)
    fileId = await page.evaluate(() => {
      for (const img of document.querySelectorAll("img")) {
        const m = /\/chat\/files\/([0-9a-f-]{36})\/(?:thumb|large)/.exec(
          img.currentSrc || img.src
        )
        if (m) return m[1]
      }
      return undefined
    })
  }
  if (!fileId)
    throw new Error("no image attachment found; set PORTAL_ATTACHMENT_ID")
  return { chatId, fileId }
}

async function measure(name: string, cold: boolean) {
  const type = types[name]
  if (!type) throw new Error(`unknown browser ${name}`)
  const browser = await type.launch()
  const [cookieName, ...rest] = cookie.split("=")
  const url = new URL(base)
  const samples: Record<Metric, Sample[]> = {
    chat: [],
    conversation: [],
    thumb: [],
    large: [],
  }
  const stuck: boolean[] = []
  const sources = new Set<string>()
  try {
    const newContext = async () => {
      const context = await browser.newContext()
      await context.addCookies([
        {
          name: cookieName,
          value: rest.join("="),
          domain: url.hostname,
          path: "/",
          secure: url.protocol === "https:",
          httpOnly: true,
        },
      ])
      return context
    }
    let context = await newContext()
    let page = await context.newPage()
    const { chatId, fileId } = await discover(page)
    for (let i = 0; i < runs; i++) {
      // Cold: a fresh context (empty cache) every run. Warm: one context,
      // and the first pass fills the cache.
      if (cold || i === 0) {
        await context.close()
        context = await newContext()
        page = await context.newPage()
      }
      const pending = new Set<string>()
      page.on("request", (r) => pending.add(r.url()))
      page.on("requestfinished", (r) => pending.delete(r.url()))
      page.on("requestfailed", (r) => pending.delete(r.url()))
      const chat = await navigation(page, "/chat")
      samples.chat.push(chat.sample)
      stuck.push(await stillLoading(page, pending))
      const conv = await navigation(page, `/chat/${chatId}`)
      samples.conversation.push(conv.sample)
      samples.thumb.push(await fileTiming(page, `/chat/files/${fileId}/thumb`))
      samples.large.push(await fileTiming(page, `/chat/files/${fileId}/large`))
      page.removeAllListeners()
    }
    for (const list of Object.values(samples))
      for (const s of list) sources.add(s.serverSource)
  } finally {
    await browser.close()
  }
  return { samples, stuck, sources: [...sources] }
}

const round = (n: number) => Math.round(n * 10) / 10

async function main() {
  const rows: Record<string, unknown>[] = []
  for (const name of browserNames) {
    for (const cold of [true, false]) {
      const cache = cold ? "cold" : "warm"
      const { samples, stuck, sources } = await measure(name, cold)
      for (const metric of metrics) {
        const list = samples[metric]
        const col = (key: keyof Split) => list.map((s) => s[key])
        rows.push({
          browser: name,
          cache,
          metric,
          n: list.length,
          p50: round(percentile(col("total"), 50)),
          p95: round(percentile(col("total"), 95)),
          server_p50: round(percentile(col("server"), 50)),
          network_p50: round(percentile(col("network"), 50)),
          client_p50: round(percentile(col("client"), 50)),
          server_source: sources.join("+"),
          still_loading_3s:
            metric === "chat"
              ? `${stuck.filter(Boolean).length}/${stuck.length}`
              : "",
        })
      }
    }
  }
  console.log("times in ms; server_source is server-timing or ttfb")
  console.table(rows)
  console.log(JSON.stringify(rows, null, 2))
}

if (import.meta.main) await main()
