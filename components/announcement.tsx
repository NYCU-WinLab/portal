import * as React from "react"
import { CheckIcon, MegaphoneIcon } from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { cn } from "@/lib/utils"

// A lab announcement inside a chat message: a label, its title and its text
// in one framed card. While the reader has not read it, the whole frame is
// the primary color; once read, it is the ordinary border. Its author and
// admins also see how many have read it, with a way to see who has not.
function Announcement({
  title,
  unread = false,
  readers,
  onReaders,
  label = "公告",
  className,
  children,
  ...props
}: Omit<React.ComponentProps<"article">, "title"> & {
  title: React.ReactNode
  /** Not read yet by the reader: the frame is primary. */
  unread?: boolean
  /** How many have read it, for its author and admins only. */
  readers?: { read: number; members: number }
  /** Opens the list of who has not read it. */
  onReaders?: () => void
  label?: React.ReactNode
}) {
  return (
    <article
      data-slot="announcement"
      data-unread={unread || undefined}
      className={cn(
        "mt-1 flex max-w-prose flex-col gap-1 rounded-control border border-border px-4 py-3 data-unread:border-primary",
        className
      )}
      {...props}
    >
      <Badge variant="warning">
        <MegaphoneIcon aria-hidden />
        {label}
      </Badge>
      <p className="font-semibold wrap-anywhere">{title}</p>
      <div className="wrap-anywhere whitespace-pre-wrap">{children}</div>
      {readers && (
        <div className="flex items-center gap-2 text-muted-foreground tabular-nums">
          <CheckIcon aria-hidden className="size-4" />
          {readers.read}/{readers.members} 已讀
          {onReaders && readers.read < readers.members && (
            <button
              type="button"
              onClick={onReaders}
              className="relative ml-auto font-medium text-primary after:absolute after:-inset-2.5"
            >
              看誰還沒讀
            </button>
          )}
        </div>
      )}
      {unread && <span className="sr-only">未讀</span>}
    </article>
  )
}

export { Announcement }
