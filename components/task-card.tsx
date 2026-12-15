import * as React from "react"
import { CalendarIcon } from "lucide-react"

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { cn } from "@/lib/utils"

// A task inside a chat message, in the same frame as an announcement: its
// status on top, then its subject and what is asked, then when it is due and
// who does it. A finished task (done or cancelled) keeps its place in the
// conversation with a quiet subject, so open ones stand out.
function TaskCard({
  title,
  status,
  finished = false,
  due,
  overdue = false,
  assignees = [],
  className,
  children,
  ...props
}: Omit<React.ComponentProps<"article">, "title"> & {
  title: React.ReactNode
  /** The status Badge, or a menu trigger around it for those who may
   * change it. */
  status: React.ReactNode
  /** Done or cancelled: the subject goes quiet. */
  finished?: boolean
  /** When it is due, already in words: "12/20". */
  due?: React.ReactNode
  /** Past due and not finished: the day is in the warning color. */
  overdue?: boolean
  assignees?: { name: string; image?: string | null }[]
}) {
  return (
    <article
      data-slot="task-card"
      data-finished={finished || undefined}
      className={cn(
        "mt-1 flex max-w-prose flex-col gap-1 rounded-control border border-border px-4 py-3",
        className
      )}
      {...props}
    >
      <div className="flex">{status}</div>
      <p
        className={cn(
          "font-semibold wrap-anywhere",
          finished && "text-muted-foreground"
        )}
      >
        {title}
      </p>
      {children && (
        <div className="line-clamp-4 wrap-anywhere whitespace-pre-wrap">
          {children}
        </div>
      )}
      {(due || assignees.length > 0) && (
        <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 pt-1 text-muted-foreground">
          {due && (
            <span
              data-slot="task-card-due"
              className={cn(
                "flex items-center gap-1.5 tabular-nums",
                overdue && !finished && "text-warning"
              )}
            >
              <CalendarIcon aria-hidden className="size-4" />
              {due}
              {overdue && !finished && <span className="sr-only">已過期</span>}
            </span>
          )}
          {assignees.length > 0 && (
            <span className="flex min-w-0 items-center gap-2">
              <span className="flex shrink-0 -space-x-1">
                {assignees.slice(0, 4).map((a, i) => (
                  <Avatar key={i} aria-hidden className="size-6">
                    {a.image && <AvatarImage src={a.image} />}
                    <AvatarFallback>{a.name.slice(0, 1)}</AvatarFallback>
                  </Avatar>
                ))}
              </span>
              <span className="truncate">
                {assignees.map((a) => a.name).join("、")}
              </span>
            </span>
          )}
        </div>
      )}
    </article>
  )
}

export { TaskCard }
