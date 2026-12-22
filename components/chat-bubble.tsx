"use client"

import { MessageCircleIcon, XIcon } from "lucide-react"
import { catchError } from "next/error"
import { usePathname } from "next/navigation"
import * as React from "react"

import { theBubble, watchBubble } from "@/components/chat-bubble-state"
import { WindowFrame } from "@/components/window-frame"
import { loadExtra } from "@/lib/reload-dead"
import { cn } from "@/lib/utils"

// The whole of chat loads with the first look at the button, never with the
// page.
const load = () => loadExtra(() => import("@/app/chat/window"))
const ChatWindow = React.lazy(() =>
  load().then((module) => ({ default: module.ChatWindow }))
)

// A tab left open over a deploy may ask for code that is gone. The page under
// the window must not go with it; a full load of chat brings the new build.
const Guard = catchError(({ onClose }: { onClose: () => void }) => (
  <WindowFrame label="聊天" onClose={onClose}>
    <div className="flex flex-1 flex-col items-center justify-center gap-4 text-muted-foreground">
      <p role="alert">聊天打不開</p>
      {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- a full load, for the new build */}
      <a href="/chat" className="text-primary underline underline-offset-4">
        開啟 Chat
      </a>
    </div>
  </WindowFrame>
))
// The click reports a failure; a hover only gets ahead of it.
const warm = () => void load().catch(() => {})

/** Which conversation the window shows; without an id, the list. */
export type ChatView = { id?: string; hit?: number }
type Kept = { open: boolean; view: ChatView }

const closed: Kept = { open: false, view: {} }
const keyOf = (session: string) => `chat-window:${session}`

// Storage can be off or full: the window then lives as long as the page.
function readKept(session: string): Kept {
  try {
    const kept = sessionStorage.getItem(keyOf(session))
    return kept ? { ...closed, ...(JSON.parse(kept) as Partial<Kept>) } : closed
  } catch {
    return closed
  }
}

// A phone has the count beside the name, one tap from Chat, and no room for a
// window over a page.
const wide = "(width >= 48rem)"
const watchWide = (changed: () => void) => {
  const query = matchMedia(wide)
  query.addEventListener("change", changed)
  return () => query.removeEventListener("change", changed)
}

/** The round button in the bottom right corner of every page but chat, and
 * the window it opens. It sits in the root layout, so the window stays as it
 * is while the member moves between pages. */
export function ChatBubble() {
  const pathname = usePathname()
  const bubble = React.useSyncExternalStore(watchBubble, theBubble, () => null)
  const roomy = React.useSyncExternalStore(
    watchWide,
    () => matchMedia(wide).matches,
    () => false
  )
  const inChat = pathname === "/chat" || pathname.startsWith("/chat/")
  if (!bubble || !roomy || inChat) return null
  return (
    <Bubble
      key={bubble.session}
      session={bubble.session}
      count={bubble.count}
    />
  )
}

function Bubble({ session, count }: { session: string; count: number }) {
  // Back after a reload (a new build) or a visit to chat.
  const [{ open, view }, setKept] = React.useState(() => readKept(session))
  // Only what the member opens takes the focus, not what was open already.
  const [pressed, setPressed] = React.useState(false)
  const button = React.useRef<HTMLButtonElement>(null)
  const keep = (next: Kept) => {
    setKept(next)
    try {
      sessionStorage.setItem(keyOf(session), JSON.stringify(next))
    } catch {}
  }
  const close = () => {
    keep({ open: false, view })
    button.current?.focus()
  }
  const label = open
    ? "關閉聊天"
    : count > 0
      ? `聊天，${count} 則未讀訊息`
      : "聊天"
  return (
    <div
      data-slot="chat-bubble"
      className="pointer-events-none fixed right-4 bottom-(--bubble-bottom) z-40 flex flex-col items-end gap-2 *:pointer-events-auto"
    >
      {open && (
        <Guard onClose={close}>
          <React.Suspense>
            <ChatWindow
              view={view}
              takeFocus={pressed}
              onView={(next) => {
                setPressed(true)
                keep({ open: true, view: next })
              }}
              onClose={close}
              onLeave={() => keep({ open: false, view })}
            />
          </React.Suspense>
        </Guard>
      )}
      <button
        ref={button}
        type="button"
        aria-label={label}
        aria-expanded={open}
        onPointerEnter={warm}
        onFocus={warm}
        onClick={() => {
          if (open) return close()
          setPressed(true)
          keep({ open: true, view })
        }}
        className="relative flex size-12 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-md transition-colors duration-state outline-none hover:bg-primary/90 focus-visible:ring-3 focus-visible:ring-primary/50 [&_svg]:size-5"
      >
        {open ? <XIcon /> : <MessageCircleIcon />}
        {!open && count > 0 && (
          <span
            aria-hidden
            className={cn(
              "absolute -top-1.5 -right-1.5 flex h-6 min-w-6 items-center justify-center rounded-full bg-destructive px-1.5 font-medium text-background tabular-nums"
            )}
          >
            {count > 99 ? "99+" : count}
          </span>
        )}
      </button>
    </div>
  )
}
