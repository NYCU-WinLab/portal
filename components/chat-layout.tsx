"use client"

import * as React from "react"

import { cn } from "@/lib/utils"

type ChatView = "channels" | "conversation" | "aside"

const noSubscription = () => () => {}

// Chat as three panes side by side, the way Discord lays it out: the
// channel list, the conversation, and an aside (the members). Panes are split by a line, never by a second fill: layer 1
// keeps one surface. Below md only one pane fits, so the page says which
// one shows (view) and the panes follow each other like screens of a phone
// app (list, conversation, members); the breadcrumb leads back. Between md
// and lg an open aside takes the channel list's place.
// Put it in app-shell's fill layout: it takes the height it is given and
// each pane scrolls on its own, down to the window's edge, with the space
// under the last row inside what scrolls (pb-edge). The lines between panes
// start at the shell's line under the top corners; each pane keeps 16px,
// the space at its sides, between that line and its first row of 48px, so
// the first rows share one middle line.
// The list and the aside are equally wide, whatever the aside holds. It
// slides open and shut, its content at full width from the start, so nothing
// in it wraps again on the way.
function ChatLayout({
  channels,
  aside,
  view = "conversation",
  labels = { channels: "對話", conversation: "訊息" },
  className,
  children,
}: {
  /** The channel list (channel-list). */
  channels: React.ReactNode
  /** Members (member-list in a ChatPane); none hides the pane. */
  aside?: React.ReactNode
  /** Which pane a phone shows. */
  view?: ChatView
  /** What the list and the middle are to a screen reader, outside chat. */
  labels?: { channels: string; conversation: string }
  className?: string
  /** The conversation (ChatPane). */
  children: React.ReactNode
}) {
  // What the aside held stays until it has slid shut.
  const [shown, setShown] = React.useState(aside)
  if (aside && aside !== shown) setShown(aside)
  const open = !!aside
  React.useEffect(() => {
    if (open) return
    const timer = setTimeout(() => setShown(undefined), 250)
    return () => clearTimeout(timer)
  }, [open])
  // A page that opens with the aside shows it at once.
  const hydrated = React.useSyncExternalStore(
    noSubscription,
    () => true,
    () => false
  )

  return (
    <div
      data-slot="chat-layout"
      className={cn("flex min-h-0 w-full flex-1", className)}
    >
      <nav
        aria-label={labels.channels}
        className={cn(
          "min-h-0 w-full scroll-pb-edge flex-col overflow-y-auto pt-4 md:flex md:w-72 md:shrink-0 md:pr-4 xl:w-80",
          view === "channels" ? "flex" : "hidden",
          aside && "md:hidden lg:flex"
        )}
      >
        {channels}
      </nav>
      <section
        aria-label={labels.conversation}
        className={cn(
          "min-h-0 min-w-0 flex-1 flex-col md:flex md:border-l md:border-border md:pl-4",
          view === "conversation" ? "flex" : "hidden",
          aside && "md:border-l-0 md:pl-0 lg:border-l lg:pl-4"
        )}
      >
        {children}
      </section>
      {(aside || shown) && (
        // The clip at the window's side is 4px out, for focus rings.
        <div
          inert={!open}
          className={cn(
            "min-h-0 w-full md:-mr-1 md:flex md:shrink-0 md:overflow-hidden md:transition-all md:duration-overlay md:motion-reduce:transition-none",
            view === "aside" ? "flex" : "hidden",
            open ? "md:w-77 xl:w-85" : "md:w-0 md:opacity-0",
            hydrated && "starting:md:w-0 starting:md:opacity-0"
          )}
        >
          <aside className="flex min-h-0 w-full shrink-0 flex-col md:mr-1 md:ml-4 md:w-72 md:border-l md:border-border md:pl-4 xl:w-80">
            {aside ?? shown}
          </aside>
        </div>
      )}
    </div>
  )
}

// One pane with a head row, a body that scrolls (a message-list) and a foot
// that stays at the bottom (a composer). The conversation and the members
// are both panes. What is at the bottom keeps clear of the window's edge: a
// composer by space under it, a message-list without one, like a
// member-list, by padding that scrolls with it. Anything else that can end a
// pane takes pb-edge itself.
function ChatPane({
  title,
  detail,
  actions,
  footer,
  className,
  children,
}: {
  /** The channel's name, or what the pane holds. */
  title: React.ReactNode
  /** Muted, after the title: a channel's topic. */
  detail?: React.ReactNode
  /** Icon buttons on the right: members, settings, close. */
  actions?: React.ReactNode
  footer?: React.ReactNode
  className?: string
  children: React.ReactNode
}) {
  return (
    <div
      data-slot="chat-pane"
      className={cn(
        "flex min-h-0 flex-1 flex-col **:data-[slot=composer]:pb-edge",
        className
      )}
    >
      <header className="flex min-h-16 shrink-0 items-center gap-2 pt-4">
        <div className="flex min-w-0 flex-1 items-baseline gap-2">
          <h2 className="max-w-full shrink-0 truncate font-semibold">
            {title}
          </h2>
          {detail && (
            <span className="truncate text-muted-foreground">{detail}</span>
          )}
        </div>
        {actions && <div className="flex shrink-0 items-center">{actions}</div>}
      </header>
      <div
        className={cn(
          "flex min-h-0 flex-1 flex-col",
          !footer &&
            "not-has-data-[slot=composer]:**:data-[slot=message-list]:scroll-pb-edge not-has-data-[slot=composer]:**:data-[slot=message-list]:pb-edge"
        )}
      >
        {children}
      </div>
      {footer && (
        <div className="shrink-0 pt-2 not-has-data-[slot=composer]:pb-edge">
          {footer}
        </div>
      )}
    </div>
  )
}

export { ChatLayout, ChatPane, type ChatView }
