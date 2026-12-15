/**
 * Runs `open` once the page's `load` event is done (at once when it already
 * is), so a long-lived EventSource does not keep Chrome's tab spinner going.
 * `open` returns its own cleanup. Call the returned function to cancel a
 * pending start, or to run that cleanup if it already started.
 */
export function afterLoad(open: () => () => void): () => void {
  let close: (() => void) | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let cancelled = false
  const start = () => {
    window.removeEventListener("load", start)
    // A tick after `load`, so the spinner can stop first.
    timer = setTimeout(() => {
      if (!cancelled) close = open()
    }, 0)
  }
  if (document.readyState === "complete") start()
  else window.addEventListener("load", start)
  return () => {
    cancelled = true
    window.removeEventListener("load", start)
    clearTimeout(timer)
    close?.()
  }
}
