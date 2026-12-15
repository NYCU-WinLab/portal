import * as React from "react"

import { cn } from "@/lib/utils"

type ChatView = "channels" | "conversation" | "aside"

// Chat as three panes side by side, the way Discord lays it out: the
// channel list, the conversation, and an aside (the members). Panes are split by a line, never by a second fill: layer 1
// keeps one surface. Below md only one pane fits, so the page says which
// one shows (view) and the panes follow each other like screens of a phone
// app (list, conversation, members); the breadcrumb leads back. Between md
// and lg an open aside takes the channel list's place.
// Put it in app-shell's fill layout: it takes the height it is given and
// each pane scrolls on its own, down to the window's edge, with the space
// under the last row inside what scrolls (pb-edge).
function ChatLayout({
  channels,
  aside,
  view = "conversation",
  className,
  children,
}: {
  /** The channel list (channel-list). */
  channels: React.ReactNode
  /** Members (member-list in a ChatPane); none hides the pane. */
  aside?: React.ReactNode
  /** Which pane a phone shows. */
  view?: ChatView
  className?: string
  /** The conversation (ChatPane). */
  children: React.ReactNode
}) {
  return (
    <div
      data-slot="chat-layout"
      className={cn("flex min-h-0 w-full flex-1", className)}
    >
      <nav
        aria-label="對話"
        className={cn(
          "min-h-0 w-full scroll-pb-edge flex-col overflow-y-auto md:flex md:w-64 md:shrink-0 md:pr-4 lg:w-72",
          view === "channels" ? "flex" : "hidden",
          aside && "md:hidden lg:flex"
        )}
      >
        {channels}
      </nav>
      <section
        aria-label="訊息"
        className={cn(
          "min-h-0 min-w-0 flex-1 flex-col md:flex md:border-l md:border-border md:pl-4",
          view === "conversation" ? "flex" : "hidden",
          aside && "md:border-l-0 md:pl-0 lg:border-l lg:pl-4"
        )}
      >
        {children}
      </section>
      {aside && (
        <aside
          className={cn(
            "min-h-0 w-full flex-col md:ml-4 md:flex md:w-80 md:shrink-0 md:border-l md:border-border md:pl-4 xl:w-96",
            view === "aside" ? "flex" : "hidden"
          )}
        >
          {aside}
        </aside>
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
      <header className="flex min-h-12 shrink-0 items-center gap-2">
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
