/** What the page's shell tells the chat bubble in the root layout: whose
 * sign-in it is and how many messages are unread. null on a page without
 * the shell, or signed out. */
export type Bubble = { session: string; count: number }

let bubble: Bubble | null = null
const listeners = new Set<() => void>()
const tell = () => listeners.forEach((listener) => listener())

/** The page has the bubble until the function returned is called. */
export function showBubble(next: Bubble) {
  bubble = next
  tell()
  return () => {
    // The next page's shell may have spoken already.
    if (bubble !== next) return
    bubble = null
    tell()
  }
}

export function watchBubble(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
export const theBubble = () => bubble
