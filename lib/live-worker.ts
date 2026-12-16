import { type LiveEvent, type LiveSource, liveSource } from "./live-source"

// The shared worker that holds the event streams for every open tab of one
// signed-in browser (issue 605). Each page used to hold its own three, and a
// browser on HTTP/1.1 has six connections per site, so two chat tabs left none
// for a third page. lib/live-events.ts is the page's side.

/** From a page: follow a stream, "ping" (answer, and wake streams that gave
 * up), "bye" (the page is gone). */
export type ToWorker = { url: string; types: string[] } | "ping" | "bye"
/** To a page: the stream opened (again), an event on it, or the answer to a
 * ping: the lock this worker holds for as long as it lives. */
export type FromWorker = { url: string; event?: LiveEvent } | { alive: string }

// A browser tells nobody when a shared worker ends, and WebKit ends it with
// the tab that started it. It does give up the worker's locks, so a page that
// waits for this one knows at once.
const alive = `live-${crypto.randomUUID()}`
const held = new Promise<void>((done) => {
  void navigator.locks.request(alive, () => {
    done()
    return new Promise(() => {})
  })
})

const streams = new Map<
  string,
  { source: LiveSource; ports: Set<MessagePort> }
>()

function follow(port: MessagePort, url: string, types: string[]) {
  let stream = streams.get(url)
  if (!stream) {
    const ports = new Set<MessagePort>()
    const tell = (message: FromWorker) =>
      ports.forEach((each) => each.postMessage(message))
    const source = liveSource(
      url,
      () => tell({ url }),
      (event) => tell({ url, event })
    )
    stream = { source, ports }
    streams.set(url, stream)
  }
  stream.source.listen(types)
  if (stream.ports.has(port)) return
  stream.ports.add(port)
  // Opened for an earlier tab: this one has not heard it yet.
  if (stream.source.isOpen()) port.postMessage({ url } satisfies FromWorker)
}

function serve(port: MessagePort) {
  port.onmessage = ({ data }: MessageEvent<ToWorker>) => {
    if (data === "ping") {
      void held.then(() => port.postMessage({ alive } satisfies FromWorker))
      for (const { source } of streams.values()) source.retry()
    } else if (data === "bye") {
      for (const { ports } of streams.values()) ports.delete(port)
      port.close()
    } else follow(port, data.url, data.types)
  }
}

addEventListener("connect", (event) => {
  serve((event as MessageEvent).ports[0])
})
