"use client"

import * as React from "react"
import Link from "next/link"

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
    <section aria-labelledby={id} className={cn("flex flex-col", className)}>
      <div className="flex h-10 items-center justify-between gap-2 pl-3">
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
  unread = false,
  mentions = 0,
  current = false,
  end,
  className,
}: {
  href: string
  /** A 20px icon (# or a lock) or an avatar. */
  icon?: React.ReactNode
  /** The name; a person or an agent in a direct message as a NameLine. */
  label: React.ReactNode
  /** A second muted line: a due date, the last message. */
  detail?: React.ReactNode
  unread?: boolean
  mentions?: number
  current?: boolean
  /** After the label, instead of the mention count: a status badge, a
   * join button. */
  end?: React.ReactNode
  className?: string
}) {
  return (
    <li className="relative">
      {unread && !current && (
        <span
          aria-hidden
          className="absolute top-1/2 left-0 h-2 w-1 -translate-y-1/2 rounded-full bg-foreground"
        />
      )}
      <Link
        href={href}
        prefetch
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
            {unread && <span className="sr-only">，有新訊息</span>}
          </span>
          {detail && (
            <span className="truncate font-normal text-muted-foreground">
              {detail}
            </span>
          )}
        </span>
        {end ??
          (mentions > 0 && (
            <span
              aria-label={`${mentions} 則提到你`}
              className="flex h-6 min-w-6 shrink-0 items-center justify-center rounded-full bg-primary px-2 font-medium text-primary-foreground tabular-nums"
            >
              {mentions}
            </span>
          ))}
      </Link>
    </li>
  )
}

export { ChannelItem, ChannelList, ChannelSection }
