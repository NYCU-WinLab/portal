export type LiveEvent = { type: string; data: string }

const RETRY_MS = 2000
const SLOW_RETRY_MS = 60_000
const QUICK_TRIES = 60

/**
 * One event stream that comes back. A browser gives an EventSource up for good
 * when a reconnect gets anything but 200, and while a deploy restarts the
 * portal the gateway answers 502: pages stayed silent until someone reloaded
 * them (issue 566). This opens it again. It runs in the shared worker
 * (live-worker.ts), or in a page that has none.
 */
export function liveSource(
  url: string,
  onOpen: () => void,
  onEvent: (event: LiveEvent) => void
) {
  const types = new Set<string>()
  let source: EventSource
  let timer: ReturnType<typeof setTimeout> | undefined
  let tries = 0

  const relay = (event: Event) =>
    onEvent({ type: event.type, data: String((event as MessageEvent).data) })
  const open = () => {
    clearTimeout(timer)
    source = new EventSource(url)
    for (const type of types) source.addEventListener(type, relay)
    source.onopen = () => {
      tries = 0
      onOpen()
    }
    source.onerror = () => {
      if (source.readyState !== EventSource.CLOSED) return
      // Signed out meanwhile, or gone for long: slower.
      timer = setTimeout(open, tries++ < QUICK_TRIES ? RETRY_MS : SLOW_RETRY_MS)
    }
  }
  open()

  return {
    /** Passes these event types on too. */
    listen(wanted: string[]) {
      for (const type of wanted) {
        if (types.has(type)) continue
        types.add(type)
        source.addEventListener(type, relay)
      }
    },
    isOpen: () => source.readyState === EventSource.OPEN,
    /** The network or the member is back: do not wait for the timer. */
    retry() {
      if (source.readyState === EventSource.CLOSED) open()
    },
  }
}

export type LiveSource = ReturnType<typeof liveSource>
