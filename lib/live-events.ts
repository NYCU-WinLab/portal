import { afterLoad } from "@/components/after-load"
import { isStale, whenCurrent } from "@/lib/new-version"

const RETRY_MS = 2000
const SLOW_RETRY_MS = 60_000
const QUICK_TRIES = 60

/**
 * Follows one of the portal's event streams for as long as the page is open.
 * A browser gives an EventSource up for good when a reconnect gets anything
 * but 200, and while a deploy restarts the portal the gateway answers 502: pages
 * stayed silent until someone reloaded them (issue 566). This opens it again.
 *
 * A stream that comes back may come from a new build, so the version is asked
 * first; a page of an old build handles no more events, because its next
 * refresh would be a full page load at any moment.
 */
export function liveEvents(
  url: string,
  types: string[],
  onEvent: (event: MessageEvent) => void,
  /** Back after a drop: catch up on what was missed. */
  onReopen: () => void,
  /** Also catch up when it first opens. */
  { first = false } = {}
) {
  let source: EventSource | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let opened = false
  let closed = false
  let tries = 0

  const open = () => {
    clearTimeout(timer)
    source = new EventSource(url)
    for (const type of types)
      source.addEventListener(type, (event) => {
        if (!isStale()) onEvent(event as MessageEvent)
      })
    source.onopen = () => {
      tries = 0
      if (opened) void whenCurrent(onReopen, () => closed)
      else if (first) onReopen()
      opened = true
    }
    source.onerror = () => {
      if (source?.readyState !== EventSource.CLOSED) return
      // Signed out meanwhile, or gone for long: slower.
      timer = setTimeout(open, tries++ < QUICK_TRIES ? RETRY_MS : SLOW_RETRY_MS)
    }
  }
  const back = () => {
    if (source?.readyState === EventSource.CLOSED) open()
  }
  // After the load event, or Chrome's tab spinner keeps going (issue 600).
  const cancel = afterLoad(() => {
    open()
    addEventListener("online", back)
    return () => {
      removeEventListener("online", back)
      source?.close()
    }
  })
  return () => {
    closed = true
    clearTimeout(timer)
    cancel()
  }
}
