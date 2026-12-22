"use client"

import * as React from "react"
import Link from "next/link"

import { CountBadge } from "@/components/ui/badge"
import { cn } from "@/lib/utils"

// The left pane of chat: sections (channels, direct messages) of rows, as in Discord. A row
// with unread messages is in the foreground color, medium weight, with a
// short bar at its left edge; mentions add a count in primary. The current
// row has the muted fill, the one fill a row ever gets.
function ChannelList({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="channel-list"
      className={cn("flex flex-col gap-4 pb-edge", className)}
      {...props}
    />
  )
}

function ChannelSection({
  title,
  action,
  className,
  children,
}: {
  title: string
  /** One icon button at the end of the title, such as a new channel (+). */
  action?: React.ReactNode
  className?: string
  children: React.ReactNode
}) {
  const id = React.useId()
  return (
    <section
      aria-labelledby={id}
      className={cn("group/section flex flex-col", className)}
    >
      {/* First in the list, the title is on the middle line of the heads of
        the panes beside it (chat-layout). */}
      <div className="flex h-10 items-center justify-between gap-2 pl-3 group-first/section:h-12">
        <h3 id={id} className="font-medium text-muted-foreground">
          {title}
        </h3>
        {action}
      </div>
      <ul className="flex flex-col">{children}</ul>
    </section>
  )
}

function ChannelItem({
  href,
  icon,
  label,
  detail,
  unread = 0,
  alert = false,
  current = false,
  end,
  time,
  onNavigate,
  prefetch = true,
  className,
}: {
  href: string
  /** Off for a link to a route handler, which prefetching would run. */
  prefetch?: boolean
  /** A 20px icon (# or a lock) or an avatar. */
  icon?: React.ReactNode
  /** The name; a person or an agent in a direct message as a NameLine. */
  label: React.ReactNode
  /** A second muted line: a due date, the last message. */
  detail?: React.ReactNode
  /** Messages not read yet: the name in bold and the number at the end;
   * true is bold alone. */
  unread?: number | boolean
  /** They ask for the reader (a direct message, a mention): a filled badge.
   * Without it the number stays quiet. */
  alert?: boolean
  current?: boolean
  /** After the label, before the number: a status badge, a join button. */
  end?: React.ReactNode
  /** When the last message came, at the end of the first line; the number
   * then sits under it. For a list by time. */
  time?: React.ReactNode
  /** Runs instead of or before going there: preventDefault keeps the page. */
  onNavigate?: React.ComponentProps<typeof Link>["onNavigate"]
  className?: string
}) {
  const number = typeof unread === "number" && unread > 0 && (
    <CountBadge
      count={unread}
      quiet={!alert}
      role="img"
      aria-label={`${unread} 則未讀訊息`}
    />
  )
  return (
    <li>
      <Link
        href={href}
        onNavigate={onNavigate}
        prefetch={prefetch}
        aria-current={current ? "page" : undefined}
        className={cn(
          "flex min-h-10 items-center gap-3 rounded-control px-3 py-2 text-muted-foreground transition-colors duration-state outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 [&_svg]:size-5 [&_svg]:shrink-0",
          unread && "font-medium text-foreground",
          current && "bg-muted text-foreground",
          className
        )}
      >
        {icon}
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate">
            {label}
            {unread === true && <span className="sr-only">，有新訊息</span>}
          </span>
          {detail && (
            <span className="truncate font-normal text-muted-foreground">
              {detail}
            </span>
          )}
        </span>
        {end}
        {time ? (
          <span className="flex shrink-0 flex-col items-end self-stretch font-normal text-muted-foreground tabular-nums">
            {time}
            {number}
          </span>
        ) : (
          number
        )}
      </Link>
    </li>
  )
}

export { ChannelItem, ChannelList, ChannelSection }
