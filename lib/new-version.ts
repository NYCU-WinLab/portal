// A page keeps the JavaScript it was loaded with. After a deploy that is the
// old build: its server actions are unknown to the new server and the next
// refresh is a full page load, which used to throw away a half-written
// message. This module knows which build the page came from, learns which one
// the portal runs now, and decides when the page loads itself again (issue
// 566). It lives outside React, so it still works when a page fails to draw.

/** What the page may not be interrupted in. A call also hides the bar. */
export type Hold = "work" | "call"

type State = {
  /** The portal runs another build than this page. */
  stale: boolean
  /** Something the member pressed did not happen because of that. */
  failed: boolean
  inCall: boolean
}

const RELOADED = "portal:reloaded-for"
const FAILED = "portal:press-failed"
const SCROLL = "portal:scroll"
const PRESS_MS = 1000
const POLL_MS = 5 * 60_000

let loaded: string | null = null
let latest: string | null = null
let state: State = { stale: false, failed: false, inCall: false }
const START = state
const holds = new Map<symbol, Hold>()
/** Fields the member typed in. */
const typed = new Set<HTMLElement>()
let lastPress = -Infinity
let waiting: ReturnType<typeof setInterval> | undefined

const listeners = new Set<() => void>()
export const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
export const getState = () => state
export const getServerState = () => START
const set = (change: Partial<State>) => {
  state = { ...state, ...change }
  listeners.forEach((listener) => listener())
}

export const isStale = () => state.stale

/** Keeps the page from loading itself again until the returned function is
 * called. */
export function hold(kind: Hold) {
  const key = Symbol(kind)
  const tell = () => set({ inCall: [...holds.values()].includes("call") })
  holds.set(key, kind)
  tell()
  return () => {
    holds.delete(key)
    tell()
  }
}

const textOf = (field: HTMLElement) =>
  field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement
    ? field.value
    : field.isContentEditable
      ? (field.textContent ?? "")
      : ""

// Open dialogs, files chosen but not sent, and text in a message box are read
// from the page itself, so no form has to report them.
const AT_STAKE = [
  "[role=dialog]:not([data-nothing-to-lose])",
  "[role=alertdialog]",
  "[data-slot=file-upload] [data-slot=attachment]",
].join(",")

/** Loading the page again now would lose something of the member's. */
export function atStake() {
  if (holds.size || document.querySelector(AT_STAKE)) return true
  for (const field of typed) if (!field.isConnected) typed.delete(field)
  const boxes = document.querySelectorAll<HTMLElement>(
    "[data-slot=composer] textarea"
  )
  return [...typed, ...boxes].some((field) => textOf(field).trim() !== "")
}

/** The builds this tab already loaded itself again for: each gets one try, so
 * a page that keeps coming back old never loops. */
export function firstTry(
  store: Pick<Storage, "getItem" | "setItem">,
  v: string
) {
  try {
    const tried = JSON.parse(store.getItem(RELOADED) ?? "[]") as string[]
    if (tried.includes(v)) return false
    store.setItem(RELOADED, JSON.stringify([...tried, v].slice(-20)))
    return true
  } catch {
    // Nowhere to write it down: leave the reload to the member.
    return false
  }
}

/** The build the portal runs, or null when it did not say: restarting, no
 * network, a sign-in page in between. Null never leads to a reload. */
async function ask() {
  try {
    const answer = await fetch("/api/version", {
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(5000),
    })
    if (!answer.ok) return null
    const { version } = (await answer.json()) as { version?: unknown }
    return typeof version === "string" && version ? version : null
  } catch {
    return null
  }
}

/** Asks which build runs. "new" also starts the way to it. */
export async function checkVersion(): Promise<"same" | "new" | "unknown"> {
  if (!loaded) return "same"
  const version = await ask()
  if (!version) return "unknown"
  if (version === loaded) {
    // Rolled back to this page's build before it left.
    if (state.stale) {
      clearInterval(waiting)
      set({ stale: false, failed: false })
    }
    return "same"
  }
  latest = version
  if (!state.stale) {
    set({ stale: true })
    clearInterval(waiting)
    waiting = setInterval(() => void leaveWhenFree(), 1000)
  }
  void leaveWhenFree()
  return "new"
}

const RETRY_MS = 2000
const TRIES = 10

/** Waits until the portal answers, at most this many tries. */
async function whenBack(tries = Infinity) {
  for (let i = 0; i < tries; i++) {
    const answer = await checkVersion()
    if (answer !== "unknown") return answer
    await new Promise((done) => setTimeout(done, RETRY_MS))
  }
  return "unknown"
}

/** Runs a router.refresh() for a stream that came back, only if the same
 * build did: against another one Next makes it a full page load. */
export async function whenCurrent(run: () => void, gone: () => boolean) {
  if ((await whenBack()) === "same" && !gone()) run()
}

const AWAY = [502, 503, 504]
/** A refresh is held for good, and with it every action after it. */
let stuck = false

/**
 * The router's own requests, while a deploy restarts the portal. Next answers
 * a 502 or a lost connection by loading the whole page from there: the
 * gateway's bare error page, with the member's text gone. So a refresh of
 * this page waits; if another build comes back it never ends, and the page
 * leaves by itself or by the bar. A link waits too, then goes.
 */
async function routerFetch(
  send: () => Promise<Response>,
  url: URL,
  tries = 0
): Promise<Response> {
  const refresh = url.pathname === location.pathname
  // A refresh is read to its end first: one cut off halfway by the restart
  // would leave the page blank. The page shows nothing new until then anyway.
  // Which build runs is asked alongside, at no extra wait.
  const running = refresh ? ask() : Promise.resolve(null)
  const whole = async () => {
    const answer = await send()
    if (refresh) await answer.clone().arrayBuffer()
    return answer
  }
  const answer = await whole().catch((error: unknown) => {
    const aborted = error instanceof DOMException && error.name === "AbortError"
    if (aborted || !refresh) throw error
    return null
  })
  // Another build answered, after a send or an action that refreshes: Next
  // would load the page again at once. Hold it, as for a restart below.
  const by = await running
  if (refresh && by && loaded && by !== loaded) {
    void checkVersion()
    stuck = true
    return new Promise(() => {})
  }
  if (answer && !AWAY.includes(answer.status)) return answer
  const back = await whenBack(refresh ? Infinity : TRIES)
  if (refresh && back === "new") {
    stuck = true
    return new Promise(() => {})
  }
  if (back === "unknown" && answer) return answer
  if (!refresh) return send()
  // The same build answers but this request keeps failing: wait between
  // tries, and after the last one leave it to Next.
  if (back === "same") {
    if (tries >= TRIES) {
      if (answer) return answer
      throw new TypeError("Failed to fetch")
    }
    await new Promise((done) => setTimeout(done, RETRY_MS))
  }
  return routerFetch(send, url, tries + 1)
}

function reload() {
  try {
    sessionStorage.setItem(
      SCROLL,
      JSON.stringify([location.href, window.scrollY])
    )
  } catch {}
  location.reload()
}

// The browser puts a reloaded page back only when it is already tall enough,
// which a page that streams in is not.
function backToScroll() {
  try {
    const [href, y] = JSON.parse(sessionStorage.getItem(SCROLL) ?? "[]")
    sessionStorage.removeItem(SCROLL)
    if (href === location.href && y > 0) window.scrollTo(0, y)
  } catch {}
}

let leaving = false
async function leaveWhenFree() {
  if (leaving || !latest || atStake()) return
  leaving = true
  try {
    // It may have been hours: only go when the portal answers now.
    const version = await ask()
    if (!version || version === loaded || atStake()) return
    if (!firstTry(sessionStorage, version)) return clearInterval(waiting)
    if (state.failed) sessionStorage.setItem(FAILED, "1")
    reload()
  } finally {
    leaving = false
  }
}

/** The button. False when the portal does not answer: the page stays. */
export async function reloadNow() {
  if (!(await ask())) return false
  reload()
  return true
}

/** True once after a page loaded itself again over a press that failed. */
export function takeFailedPress() {
  try {
    const failed = sessionStorage.getItem(FAILED) !== null
    sessionStorage.removeItem(FAILED)
    return failed
  } catch {
    return false
  }
}

let watching = false
/** Starts once per page load with the build the server drew it with. */
export function watchVersion(version: string) {
  if (watching) return
  watching = true
  loaded = version
  backToScroll()

  addEventListener(
    "input",
    ({ target }) => {
      if (target instanceof HTMLElement) typed.add(target)
    },
    true
  )
  const press = ({ type }: Event) => {
    lastPress = performance.now()
    if (stuck && type === "submit") set({ failed: true })
  }
  for (const type of ["click", "keydown", "submit"])
    addEventListener(type, press, true)

  const check = () => {
    if (document.visibilityState === "visible") void checkVersion()
  }
  document.addEventListener("visibilitychange", check)
  addEventListener("online", check)
  window.addEventListener("pageshow", (event) => event.persisted && check())
  setInterval(check, POLL_MS)

  // A page that failed, maybe because the portal went away under it. Its
  // streams may be gone with it, so nothing else would notice the new build.
  let asking = false
  const broke = async () => {
    if (asking) return
    asking = true
    await whenBack()
    asking = false
  }
  addEventListener("unhandledrejection", () => void broke())
  // Or a build file that is gone: only capture sees a script's load error.
  addEventListener(
    "error",
    ({ target }) => {
      const url =
        target instanceof HTMLScriptElement
          ? target.src
          : target instanceof HTMLLinkElement
            ? target.href
            : null
      if (target === window || url?.includes("/_next/static/")) void broke()
    },
    true
  )

  // A server action the running build does not know. Next throws it to
  // whoever called, and most callers only expect { error }, so it is seen
  // here, once for all of them. The action did not run.
  const original = window.fetch
  const watched = async (...args: Parameters<typeof fetch>) => {
    const pressed = performance.now() - lastPress < PRESS_MS
    const headers = new Headers(args[1]?.headers)
    if (headers.has("rsc") && !headers.has("next-router-prefetch"))
      return routerFetch(
        () => original(...args),
        new URL(String(args[0]), location.href)
      )
    const answer = await original(...args)
    const unknown = answer.headers.get("x-nextjs-action-not-found") === "1"
    // Pressed while the portal restarts: it did not happen either.
    const away = AWAY.includes(answer.status) && headers.has("next-action")
    if (pressed && (unknown || away)) set({ failed: true })
    if (unknown) void checkVersion()
    return answer
  }
  window.fetch = Object.assign(watched, original)
}
