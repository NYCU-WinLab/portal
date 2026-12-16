// Measures how long chat takes to open, as a member sees it (issue 572).
// Run it before and after a change, with the same settings:
//
//   BASE=https://portal.winlab.tw CHANNEL=<id> COOKIE=<session cookie value> \
//   node scripts/chat-perf.mjs
//
// The channel needs a few images near its end, sent by someone else.
// BROWSER   chromium (default) or webkit
// RUNS      samples per case (default 20); one page at a time
// PROXY     socks5://host:port, to measure from another network
// HTTP1=1   Chromium without HTTP/2, as behind some proxies
// TABS      chat pages already open in the same browser (default 0)
// SLOW      KB/s each way, with 40 ms more latency: a weak Wi-Fi (Chromium)
// CHROME    path of the Chromium to start
//
// It prints one line per case (n, p50, p95, max in ms) and, last, the
// requests still open 3 s after the load event.
import playwright from "playwright"

const env = process.env
const BASE = (env.BASE ?? "http://localhost:3000").replace(/\/$/, "")
const { CHANNEL, COOKIE, PROXY, CHROME } = env
const BROWSER = env.BROWSER ?? "chromium"
const RUNS = Number(env.RUNS ?? 20)
const TABS = Number(env.TABS ?? 0)
if (!CHANNEL || !COOKIE) throw new Error("CHANNEL and COOKIE are required")

const secure = BASE.startsWith("https:")
const browser = await playwright[BROWSER].launch({
  ...(CHROME && BROWSER === "chromium" && { executablePath: CHROME }),
  ...(PROXY && { proxy: { server: PROXY } }),
  ...(env.HTTP1 && BROWSER === "chromium" && { args: ["--disable-http2"] }),
})

/** An image not drawn by then counts as blank. */
const BLANK_MS = 12_000
const protocols = new Map()
const samples = new Map()
const add = (name, ms) => {
  if (!Number.isFinite(ms)) return
  if (!samples.has(name)) samples.set(name, [])
  samples.get(name).push(ms)
}

async function context() {
  const c = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    // WebKit on Linux disconnects on the push subscription check.
    serviceWorkers: BROWSER === "webkit" ? "block" : "allow",
  })
  await c.addCookies([
    {
      name: `${secure ? "__Secure-" : ""}better-auth.session_token`,
      value: encodeURIComponent(COOKIE),
      url: BASE,
      httpOnly: true,
      secure,
      sameSite: "Lax",
    },
  ])
  return c
}

const FILES = 'img[src*="/chat/files/"]'
/** Every image in view of the list has arrived and is drawn. */
const drawn = (selector) => {
  const seen = [...document.querySelectorAll(selector)].filter((img) => {
    const r = img.getBoundingClientRect()
    return r.bottom > 0 && r.top < innerHeight
  })
  return (
    seen.length > 0 && seen.every((img) => img.complete && img.naturalWidth)
  )
}
const firstDrawn = (selector) =>
  [...document.querySelectorAll(selector)].some(
    (img) => img.complete && img.naturalWidth
  )

/** Waits for an image state; one that never comes is its own line. */
async function seen(page, test, selector, name, t0) {
  try {
    await page.waitForFunction(test, selector, { timeout: BLANK_MS })
    add(name, performance.now() - t0)
  } catch {
    add(`${name}: STILL BLANK after ${BLANK_MS / 1000} s`, BLANK_MS)
  }
}

async function files(page, label) {
  const entries = await page.evaluate(() =>
    performance
      .getEntriesByType("resource")
      .filter((e) => e.name.includes("/chat/files/"))
      .map((e) => ({
        protocol: e.nextHopProtocol || "cache",
        variant: new URL(e.name).pathname.split("/").pop(),
        queued: e.requestStart - e.startTime,
        wait: e.responseStart - e.requestStart,
        body: e.responseEnd - e.responseStart,
      }))
  )
  for (const e of entries) {
    protocols.set(e.protocol, (protocols.get(e.protocol) ?? 0) + 1)
    // WebKit takes an image from memory without asking: nothing to time.
    if (e.protocol === "cache") continue
    add(`${label} ${e.variant}: queue`, e.queued)
    add(`${label} ${e.variant}: server + network wait`, e.wait)
    add(`${label} ${e.variant}: body`, e.body)
  }
}

/** One visit: /chat, then the conversation, then an image, then a reload. */
async function visit(c, label) {
  const page = await c.newPage()
  page.setDefaultTimeout(60_000)
  const pending = new Set()
  page.on("request", (r) => pending.add(r))
  for (const end of ["requestfinished", "requestfailed"])
    page.on(end, (r) => pending.delete(r))
  let stopped = null
  let turning = false
  let began = 0
  if (BROWSER === "chromium") {
    // The tab's own loading state: what the spinner follows.
    const cdp = await c.newCDPSession(page)
    await cdp.send("Page.enable")
    if (env.SLOW) {
      const rate = Number(env.SLOW) * 1024
      await cdp.send("Network.enable")
      await cdp.send("Network.emulateNetworkConditions", {
        offline: false,
        latency: 40,
        downloadThroughput: rate,
        uploadThroughput: rate,
      })
    }
    const { frameTree } = await cdp.send("Page.getFrameTree")
    // A page that moves within itself starts and stops again in a moment:
    // the first stop is when the page was done, and a start with no stop
    // after it is a tab that still turns.
    const mine = (then) => (e) => e.frameId === frameTree.frame.id && then()
    cdp.on(
      "Page.frameStartedLoading",
      mine(() => (turning = true))
    )
    cdp.on(
      "Page.frameStoppedLoading",
      mine(() => {
        turning = false
        stopped ??= performance.now()
      })
    )
  }

  const open = async (path, name) => {
    stopped = null
    began = performance.now()
    await page.goto(BASE + path, { waitUntil: "load" })
    const t = await page.evaluate(() => {
      const n = performance.getEntriesByType("navigation")[0]
      return {
        ttfb: n.responseStart - n.requestStart,
        html: n.responseEnd - n.requestStart,
        load: n.loadEventStart,
      }
    })
    add(`${label} ${name}: first byte`, t.ttfb)
    add(`${label} ${name}: html done`, t.html)
    add(`${label} ${name}: load event`, t.load)
  }

  await open("/chat", "/chat")
  // The last one: the count beside the page's name may link there too.
  const link = page.locator(`a[href="/chat/${CHANNEL}"]`).last()
  await link.waitFor()
  // The release notes open over the page once after a deploy.
  await page.waitForTimeout(500)
  if (await page.getByRole("dialog").count()) {
    await page.keyboard.press("Escape")
    await page.getByRole("dialog").waitFor({ state: "detached" })
  }
  let t0 = performance.now()
  await link.click()
  await page.waitForURL(`**/chat/${CHANNEL}*`)
  await page.locator(FILES).first().waitFor({ state: "attached" })
  add(`${label} open conversation: messages`, performance.now() - t0)
  const name = `${label} open conversation`
  await seen(page, firstDrawn, FILES, `${name}: first thumbnail`, t0)
  await seen(page, drawn, FILES, `${name}: thumbnails in view`, t0)

  t0 = performance.now()
  await page.locator(`button:has(${FILES})`).last().click()
  await seen(page, firstDrawn, 'img[src$="/large"]', `${label} open image`, t0)
  await files(page, label)
  await page.keyboard.press("Escape")

  await open(`/chat/${CHANNEL}`, "conversation by link")
  await seen(page, drawn, FILES, `${label} by link: thumbnails in view`, began)
  await files(page, `${label} by link`)
  await page.waitForTimeout(3000)
  if (BROWSER === "chromium")
    if (stopped && !turning)
      add(`${label} by link: tab stops loading`, stopped - began)
    else add(`${label} by link: tab STILL LOADING`, performance.now() - began)
  const left = [...pending].map(
    (r) => `${r.resourceType()} ${new URL(r.url()).pathname}`
  )
  await page.close()
  return left
}

let left = []
const crowd = []
if (TABS) {
  const c = await context()
  for (let i = 0; i < TABS; i++) {
    const page = await c.newPage()
    await page.goto(`${BASE}/chat/${CHANNEL}`)
    crowd.push(page)
  }
  for (let i = 0; i < RUNS; i++)
    try {
      left = await visit(c, `${TABS} other tabs`)
    } catch (error) {
      add("FAILED visits", 0)
      console.error(String(error).split("\n")[0])
      if (samples.get("FAILED visits").length > 2) break
    }
} else
  for (let i = 0; i < RUNS; i++) {
    const c = await context()
    try {
      await visit(c, "cold")
      left = await visit(c, "warm")
    } catch (error) {
      add("FAILED visits", 0)
      console.error(String(error).split("\n")[0])
    }
    await c.close()
  }
await browser.close()

const at = (sorted, q) =>
  Math.round(
    sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)]
  )
console.log(
  `${BROWSER} ${BASE} runs=${RUNS} tabs=${TABS}${PROXY ? " proxy" : ""}${env.HTTP1 ? " http1" : ""}${env.SLOW ? ` slow=${env.SLOW}KB/s` : ""}`
)
console.log("| case | n | p50 | p95 | max |\n|---|---|---|---|---|")
for (const [name, list] of samples) {
  const s = list.toSorted((a, b) => a - b)
  console.log(
    `| ${name} | ${s.length} | ${at(s, 0.5)} | ${at(s, 0.95)} | ${at(s, 1)} |`
  )
}
console.log("Protocols:", JSON.stringify(Object.fromEntries(protocols)))
console.log("Still open after load:", left.join(", ") || "nothing")
