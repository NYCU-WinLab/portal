import { afterLoad } from "@/components/after-load"
import { isStale, whenCurrent } from "@/lib/new-version"

import { type LiveEvent, type LiveSource, liveSource } from "./live-source"
import type { FromWorker, ToWorker } from "./live-worker"

/** A worker that does not answer within this is taken for dead. */
const ANSWER_MS = 10_000

type Follower = {
  types: string[]
  onEvent: (event: LiveEvent) => void
  /** The stream opened; again when it had been open before. */
  onOpen: () => void
}
type Stream = { followers: Set<Follower>; open: boolean; source?: LiveSource }

const streams = new Map<string, Stream>()
let session: string | null = null
/** undefined: not asked yet. null: none, the page holds its own streams. */
let worker: MessagePort | null | undefined
let answer: ReturnType<typeof setTimeout> | undefined

/** Names the sign-in this page was drawn for. Tabs share streams only within
 * one: a tab left open by another member must not feed this page. */
export function followAs(id: string) {
  session = id
}

const opened = (stream: Stream) => {
  stream.open = true
  stream.followers.forEach((follower) => follower.onOpen())
}
const heard = (stream: Stream, event: LiveEvent) =>
  stream.followers.forEach((follower) => {
    if (follower.types.includes(event.type)) follower.onEvent(event)
  })

const typesOf = (stream: Stream) => [
  ...new Set([...stream.followers].flatMap(({ types }) => types)),
]
const post = (message: ToWorker) => worker?.postMessage(message)

/** Opens the stream, or asks for types it does not pass on yet. */
function ask(url: string, stream: Stream) {
  if (worker) return post({ url, types: typesOf(stream) })
  stream.source ??= liveSource(
    url,
    () => opened(stream),
    (event) => heard(stream, event)
  )
  stream.source.listen(typesOf(stream))
}

/** No shared worker here, or it died: this page opens its own streams. */
function alone() {
  clearTimeout(answer)
  post("bye")
  worker = null
  streams.forEach((stream, url) => ask(url, stream))
}

/** Is the worker still there? A phone may end it while the app is away, and
 * nothing tells the page. */
function ping() {
  if (worker) {
    clearTimeout(answer)
    answer = setTimeout(alone, ANSWER_MS)
    post("ping")
  } else streams.forEach(({ source }) => source?.retry())
}

function connect() {
  worker = null
  if (!session || !("SharedWorker" in window && "locks" in navigator)) return
  try {
    const shared = new SharedWorker(
      new URL("./live-worker.ts", import.meta.url),
      { name: `live-${session}` }
    )
    const { port } = shared
    const current = () => worker === port
    shared.onerror = () => current() && alone()
    let known = false
    port.onmessage = ({ data }: MessageEvent<FromWorker>) => {
      if (!current()) return
      if ("alive" in data) {
        clearTimeout(answer)
        if (known) return
        known = true
        // Ours once the worker is gone: start another, with the other tabs.
        void navigator.locks.request(data.alive, () => {
          if (!current()) return
          connect()
          streams.forEach((stream, url) => ask(url, stream))
        })
        return
      }
      const stream = streams.get(data.url)
      if (!stream) return
      if (data.event) heard(stream, data.event)
      else opened(stream)
    }
    worker = port
    ping()
  } catch {
    worker = null
  }
}

function start() {
  connect()
  addEventListener("online", ping)
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") ping()
  })
  window.addEventListener("pagehide", (event) => {
    if (!event.persisted) post("bye")
  })
  // Back from the browser's page cache, where it heard nothing.
  window.addEventListener("pageshow", (event) => {
    if (!event.persisted) return
    ping()
    streams.forEach((stream) => stream.open && opened(stream))
  })
}

/**
 * Follows one of the portal's event streams for as long as the page is open.
 * The streams themselves are held once per browser, in a shared worker
 * (live-worker.ts), or once per page where there is none.
 *
 * A stream that comes back may come from a new build, so the version is asked
 * first; a page of an old build handles no more events, because its next
 * refresh would be a full page load at any moment.
 */
export function liveEvents(
  url: string,
  types: string[],
  onEvent: (event: LiveEvent) => void,
  /** Back after a drop: catch up on what was missed. */
  onReopen: () => void,
  /** Also catch up when it first opens. */
  { first = false } = {}
) {
  let before = false
  let closed = false
  const follower: Follower = {
    types,
    onEvent: (event) => {
      if (!isStale()) onEvent(event)
    },
    onOpen: () => {
      if (before) void whenCurrent(onReopen, () => closed)
      else if (first) onReopen()
      before = true
    },
  }
  // After the load event, or Chrome's tab spinner keeps going (issue 600).
  const cancel = afterLoad(() => {
    let stream = streams.get(url)
    if (!stream)
      streams.set(url, (stream = { followers: new Set(), open: false }))
    stream.followers.add(follower)
    if (worker === undefined) start()
    ask(url, stream)
    if (stream.open) follower.onOpen()
    // The stream stays: the next page in this tab follows it too.
    return () => stream.followers.delete(follower)
  })
  return () => {
    closed = true
    cancel()
  }
}
