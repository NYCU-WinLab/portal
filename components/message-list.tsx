"use client"

import * as React from "react"
import Link from "next/link"
import { EllipsisIcon } from "lucide-react"

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Badge } from "@/components/ui/badge"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"

// Messages read top to bottom, newest last. The list opens at the "new messages"
// line when there is one, else at the bottom, and follows new messages only
// while the reader is already at the bottom, so reading back never jumps.
function MessageList({
  className,
  children,
  ...props
}: React.ComponentProps<"div">) {
  const ref = React.useRef<HTMLDivElement>(null)
  const atBottom = React.useRef(true)

  React.useLayoutEffect(() => {
    const list = ref.current
    if (!list) return
    const line = list.querySelector<HTMLElement>('[data-slot="new-divider"]')
    if (line && line.offsetTop > list.clientHeight / 2)
      list.scrollTop = line.offsetTop - list.clientHeight / 3
    else list.scrollTop = list.scrollHeight
  }, [])

  React.useEffect(() => {
    const list = ref.current
    if (!list) return
    const grew = new MutationObserver(() => {
      if (atBottom.current) list.scrollTop = list.scrollHeight
    })
    grew.observe(list, { childList: true, subtree: true })
    return () => grew.disconnect()
  }, [])

  return (
    <div
      ref={ref}
      role="log"
      data-slot="message-list"
      onScroll={(event) => {
        const list = event.currentTarget
        atBottom.current =
          list.scrollHeight - list.scrollTop - list.clientHeight < 64
      }}
      className={cn(
        "flex min-h-0 flex-1 flex-col overflow-y-auto pt-4 pb-2",
        className
      )}
      {...props}
    >
      {children}
    </div>
  )
}

function Divider({
  className,
  children,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      role="separator"
      className={cn(
        "my-2 flex items-center gap-4 font-medium text-muted-foreground before:flex-1 before:border-t before:border-border after:flex-1 after:border-t after:border-border",
        className
      )}
      {...props}
    >
      {children}
    </div>
  )
}

/** Where a new day starts: today, yesterday, a date. */
function DayDivider({ children }: { children: React.ReactNode }) {
  return <Divider data-slot="day-divider">{children}</Divider>
}

/** Above the first message the reader has not seen. Keep the read mark the
 * page opened with: moving it while the page is open would take the line
 * away as it is read. */
function NewDivider() {
  return (
    <Divider
      data-slot="new-divider"
      className="text-primary before:border-primary after:max-w-0 after:border-primary"
    >
      新訊息
    </Divider>
  )
}

type Author = {
  name: string
  /** A picture; without one the avatar shows the first letter. */
  image?: string | null
  /** An agent shows whose it is and the agent badge. */
  agent?: { owner: string }
  /** A member's message sent through a program (an MCP client): its name,
   * as an outline badge. */
  via?: string
}

type MessageAction = {
  label: string
  icon: React.ReactNode
  onSelect: () => void
  /** Comes last in the menu, after a line. */
  destructive?: boolean
}

// One message. The first of a run by the same author shows the avatar, the
// name and the time; the rest of the run (grouped) shows only the text, with
// its time in the gutter on hover. Pointing at a message shows its first two
// actions as icon buttons and a ⋯ menu with all of them. A touch screen
// has no hover: tapping the message lists its actions under the text.
// Long words, links and identifiers break anywhere, so nothing is wider
// than the pane.
function Message({
  author,
  time,
  dateTime,
  grouped = false,
  title,
  mentioned = false,
  edited = false,
  deleted = false,
  actions = [],
  thread,
  className,
  children,
}: {
  author: Author
  /** As shown: 09:12. */
  time: string
  /** The moment, for the time element and screen readers. */
  dateTime: string
  grouped?: boolean
  /** The title of a thread that starts here. */
  title?: React.ReactNode
  /** The message mentions the reader: a primary tint and a bar at the left. */
  mentioned?: boolean
  edited?: boolean
  deleted?: boolean
  actions?: MessageAction[]
  /** The thread under it (MessageThread). */
  thread?: React.ReactNode
  className?: string
  children?: React.ReactNode
}) {
  const head = !grouped || !!title
  // A touch screen has no hover: tapping a message opens its actions
  // under the text, and tapping it again closes them.
  const [open, setOpen] = React.useState(false)
  const hasActions = actions.length > 0 && !deleted
  return (
    <article
      data-slot="message"
      data-open={open || undefined}
      aria-label={`${author.name}，${time}`}
      onClick={(event) => {
        if (!hasActions) return
        if ((event.target as Element).closest("a, button, [role=menu]")) return
        setOpen((now) => !now)
      }}
      className={cn(
        "group/message relative flex gap-4 rounded-control border-l-2 border-transparent px-2 py-1 transition-colors duration-state focus-within:bg-muted hover:bg-muted data-open:bg-muted",
        head && "mt-3",
        mentioned && "border-primary bg-primary/10 hover:bg-primary/10",
        className
      )}
    >
      <div className="w-10 shrink-0">
        {head ? (
          <Avatar>
            {author.image && <AvatarImage src={author.image} alt="" />}
            <AvatarFallback>{author.name.slice(0, 1)}</AvatarFallback>
          </Avatar>
        ) : (
          <time
            dateTime={dateTime}
            className="block text-right text-muted-foreground tabular-nums opacity-0 group-focus-within/message:opacity-100 group-hover/message:opacity-100 pointer-coarse:opacity-100"
          >
            {time}
          </time>
        )}
      </div>
      <div className="flex min-w-0 flex-1 flex-col">
        {head && (
          <header className="flex min-w-0 flex-wrap items-center gap-x-2">
            <span className="truncate font-medium">{author.name}</span>
            {author.agent && (
              <>
                <span className="truncate text-muted-foreground">
                  {author.agent.owner} 的 agent
                </span>
                <Badge variant="outline">agent</Badge>
              </>
            )}
            {author.via && (
              <Badge variant="outline" className="max-w-full truncate">
                {author.via}
              </Badge>
            )}
            <time
              dateTime={dateTime}
              className="text-muted-foreground tabular-nums"
            >
              {time}
            </time>
          </header>
        )}
        {title && <p className="font-semibold wrap-anywhere">{title}</p>}
        <div
          className={cn(
            "max-w-prose wrap-anywhere whitespace-pre-wrap",
            deleted && "text-muted-foreground"
          )}
        >
          {deleted ? "訊息已刪除" : children}
          {edited && !deleted && (
            <span className="text-muted-foreground">（已編輯）</span>
          )}
        </div>
        {thread}
        {hasActions && open && <TouchActions actions={actions} />}
      </div>
      {hasActions && <MessageActions actions={actions} />}
    </article>
  )
}

function MessageActions({ actions }: { actions: MessageAction[] }) {
  const quick = actions.filter((a) => !a.destructive).slice(0, 2)
  const plain = actions.filter((a) => !a.destructive)
  const risky = actions.filter((a) => a.destructive)
  const button =
    "flex size-8 items-center justify-center rounded-control text-muted-foreground transition-colors duration-state outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 [&_svg]:size-4"
  return (
    <div className="absolute -top-4 right-2 flex items-center gap-1 rounded-menu border border-border bg-overlay p-1 opacity-0 shadow-lg backdrop-blur-md transition-opacity duration-state group-focus-within/message:opacity-100 group-hover/message:opacity-100 has-data-popup-open:opacity-100 pointer-coarse:hidden">
      {quick.map((action) => (
        <Tooltip key={action.label}>
          <TooltipTrigger
            render={
              <button
                type="button"
                aria-label={action.label}
                onClick={action.onSelect}
                className={button}
              />
            }
          >
            {action.icon}
          </TooltipTrigger>
          <TooltipContent>{action.label}</TooltipContent>
        </Tooltip>
      ))}
      <DropdownMenu>
        <DropdownMenuTrigger aria-label="更多動作" className={button}>
          <EllipsisIcon />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {plain.map((action) => (
            <DropdownMenuItem key={action.label} onClick={action.onSelect}>
              {action.icon}
              {action.label}
            </DropdownMenuItem>
          ))}
          {risky.length > 0 && plain.length > 0 && <DropdownMenuSeparator />}
          {risky.map((action) => (
            <DropdownMenuItem key={action.label} onClick={action.onSelect}>
              {action.icon}
              {action.label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}

/** A row under a tapped message on a touch screen: every action as a
 * 40px button with its name, in the flow, so it never covers the text. */
function TouchActions({ actions }: { actions: MessageAction[] }) {
  return (
    <div
      data-slot="message-touch-actions"
      className="hidden flex-wrap gap-2 pt-2 pointer-coarse:flex"
    >
      {actions.map((action) => (
        <button
          key={action.label}
          type="button"
          onClick={action.onSelect}
          className={cn(
            "flex h-10 items-center gap-2 rounded-control border border-input px-3 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 [&_svg]:size-4",
            action.destructive && "text-destructive"
          )}
        >
          {action.icon}
          {action.label}
        </button>
      ))}
    </div>
  )
}

/** Under a message that has a thread: how many replies and when the last
 * came; it opens the thread. */
function MessageThread({
  href,
  count,
  last,
}: {
  href: string
  count: number
  /** When the last reply came, as shown. */
  last?: string
}) {
  return (
    <Link
      href={href}
      scroll={false}
      className="-mx-1 inline-flex items-center gap-2 rounded-control px-1 py-1 font-medium text-primary outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:min-h-10"
    >
      {count} 則回覆
      {last && (
        <span className="font-normal text-muted-foreground">最後 {last}</span>
      )}
    </Link>
  )
}

/** An @mention in a message body. */
function Mention({ children }: { children: React.ReactNode }) {
  return <span className="font-medium text-primary">{children}</span>
}

export {
  DayDivider,
  Mention,
  Message,
  MessageList,
  MessageThread,
  NewDivider,
  type Author,
  type MessageAction,
}
