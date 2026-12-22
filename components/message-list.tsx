"use client"

import * as React from "react"
import { CopyIcon, EllipsisIcon, ReplyIcon } from "lucide-react"

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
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
import { NameLine } from "@/components/name-line"
import { floatingClassName } from "@/lib/floating"
import {
  ReactionButton,
  ReactionChips,
  ReactionDialog,
  ReactionMenuRow,
  type OnReact,
  type Reaction,
} from "@/components/reactions"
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
    // The box under the list grows (a reply, files, more lines, a keyboard):
    // the newest message stays in sight. Whether the list was at the bottom
    // is worked out from the height before the change, not from atBottom: a
    // jump to a message in the same frame has not sent its scroll event yet.
    let height = list.clientHeight
    const shrank = new ResizeObserver(() => {
      const was = height
      height = list.clientHeight
      if (height === was) return
      if (list.scrollHeight - list.scrollTop - was < 64)
        list.scrollTop = list.scrollHeight
    })
    shrank.observe(list)
    return () => {
      grew.disconnect()
      shrank.disconnect()
    }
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
        "flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto pt-4 pb-2",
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

/** Something that happened in the conversation, not said by anyone: a
 * changed name. One quiet line, with no avatar, time or actions. */
function SystemLine({ children }: { children: React.ReactNode }) {
  return (
    <p
      data-slot="system-line"
      className="mt-3 shrink-0 px-2 py-1 text-center wrap-anywhere text-muted-foreground"
    >
      {children}
    </p>
  )
}

type Author = {
  name: string
  /** A picture; without one the avatar shows the first letter. */
  image?: string | null
  /** The name behind a nickname: shown muted after it. */
  original?: string | null
  /** An agent shows whose it is. */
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
  /** Only in the menus, never as an icon beside them. */
  menuOnly?: boolean
  /** On a touch screen, swiping the message left runs it: the reply. */
  swipe?: boolean
}

// One message. The first of a run by the same author shows the avatar, the
// name and the time; the rest of the run (grouped) shows only the text, with
// its time in the gutter on hover. Pointing at a message shows its first two
// actions as icon buttons and a ⋯ menu with all of them. A touch screen
// works like Telegram: a long press opens the menu (Copy first) and a swipe
// to the left runs the swipe action; a tap does nothing. Long words, links
// and identifiers break anywhere, so nothing is wider than the pane.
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
  quote,
  reactions = [],
  onReact,
  className,
  children,
}: {
  author: Author
  /** As shown: 09:12. */
  time: string
  /** The moment, for the time element and screen readers. */
  dateTime: string
  grouped?: boolean
  /** A bold first line: the subject of a task or an old titled message. */
  title?: React.ReactNode
  /** The message mentions the reader: a primary tint and a bar at the left. */
  mentioned?: boolean
  edited?: boolean
  deleted?: boolean
  actions?: MessageAction[]
  /** What it answers, above the text (ReplyQuote). */
  quote?: React.ReactNode
  /** The emoji on it, under the text. */
  reactions?: Reaction[]
  /** With it, the reader can react: a button in the bar, a row of emoji on
   * top of the long-press menu, and the chips can be pressed. */
  onReact?: OnReact
  className?: string
  children?: React.ReactNode
}) {
  const head = !grouped || !!title
  const live = !deleted
  const hasBar = actions.length > 0 || !!onReact
  const [picking, setPicking] = React.useState(false)
  const text = React.useRef<HTMLDivElement>(null)
  const menu: MessageAction[] = live
    ? [
        {
          label: "複製",
          icon: <CopyIcon />,
          onSelect: () =>
            void navigator.clipboard?.writeText(text.current?.innerText ?? ""),
        },
        ...actions,
      ]
    : []
  const swipe = live ? actions.find((a) => a.swipe) : undefined
  // A swipe moves the row with the finger, set straight on the element so
  // a drag does not re-render the list.
  const row = React.useRef<HTMLDivElement>(null)
  const hint = React.useRef<HTMLSpanElement>(null)
  const drag = React.useRef<{
    x: number
    y: number
    shift: number
    sideways?: boolean
  }>(null)
  const move = (shift: number) => {
    if (drag.current) drag.current.shift = shift
    row.current?.style.setProperty("translate", shift ? `${shift}px 0` : "")
    hint.current?.style.setProperty("opacity", String(-shift / SWIPE))
  }
  const article = (
    <article
      data-slot="message"
      aria-label={`${author.name}，${time}`}
      onTouchStart={(event) => {
        if (!swipe) return
        const t = event.touches[0]
        drag.current = { x: t.clientX, y: t.clientY, shift: 0 }
        row.current?.style.setProperty("transition", "none")
      }}
      onTouchMove={(event) => {
        const d = drag.current
        if (!d) return
        const t = event.touches[0]
        const x = t.clientX - d.x
        const y = t.clientY - d.y
        if (d.sideways === undefined) {
          if (Math.abs(x) < 8 && Math.abs(y) < 8) return
          d.sideways = x < 0 && Math.abs(x) > Math.abs(y)
        }
        if (d.sideways) move(Math.max(-SWIPE * 1.25, Math.min(0, x)))
      }}
      onTouchEnd={() => {
        if ((drag.current?.shift ?? 0) <= -SWIPE) swipe?.onSelect()
        row.current?.style.removeProperty("transition")
        move(0)
        drag.current = null
      }}
      onTouchCancel={() => {
        row.current?.style.removeProperty("transition")
        move(0)
        drag.current = null
      }}
      className={cn(
        "group/message relative flex shrink-0 gap-4 rounded-control border-l-2 border-transparent px-2 py-1 transition-colors duration-state focus-within:z-10 hover:z-10 data-popup-open:bg-muted pointer-coarse:select-none pointer-coarse:[-webkit-touch-callout:none] pointer-fine:focus-within:bg-muted pointer-fine:hover:bg-muted",
        head && "mt-3",
        mentioned && "border-primary bg-primary/10 hover:bg-primary/10",
        className
      )}
    >
      {swipe && (
        <span
          ref={hint}
          aria-hidden
          className="absolute inset-y-0 right-2 flex items-center text-muted-foreground opacity-0 [&_svg]:size-5"
        >
          <ReplyIcon />
        </span>
      )}
      <div
        ref={row}
        className="flex min-w-0 flex-1 gap-4 transition-transform duration-state"
      >
        {/* The avatar spans the name line and the first line of text: its top
          is the name's em-box top, its bottom the text's em-box bottom
          (avatar-row and avatar-row-top derive from the type tokens). */}
        <div className="w-avatar-row shrink-0">
          {head ? (
            <Avatar className="mt-avatar-row-top size-avatar-row">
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
              <NameLine
                name={author.name}
                original={author.original}
                owner={author.agent?.owner}
                className="font-medium"
              />
              {author.via && (
                <span className="max-w-40 truncate text-muted-foreground">
                  {author.via}
                </span>
              )}
              <time
                dateTime={dateTime}
                className="text-muted-foreground tabular-nums"
              >
                {time}
              </time>
            </header>
          )}
          {live && quote}
          {title && (
            <p className="leading-read font-semibold wrap-anywhere">{title}</p>
          )}
          <div
            ref={text}
            className={cn(
              "leading-read wrap-anywhere whitespace-pre-wrap",
              grouped && !quote && live && hasBar && besideBar,
              deleted && "text-muted-foreground"
            )}
          >
            {deleted ? "訊息已刪除" : children}
            {edited && !deleted && (
              <span className="text-muted-foreground">（已編輯）</span>
            )}
          </div>
          {live && <ReactionChips reactions={reactions} onReact={onReact} />}
        </div>
      </div>
      {live && hasBar && (
        <MessageActions
          grouped={grouped}
          actions={actions}
          reactions={reactions}
          onReact={onReact}
        />
      )}
    </article>
  )
  if (!live) return article
  return (
    <>
      <ContextMenu>
        <ContextMenuTrigger render={article} />
        <ContextMenuContent>
          {onReact && (
            <>
              <ReactionMenuRow
                reactions={reactions}
                onReact={onReact}
                onMore={() => setPicking(true)}
              />
              <DropdownMenuSeparator />
            </>
          )}
          <MenuItems actions={menu} />
        </ContextMenuContent>
      </ContextMenu>
      {onReact && (
        <ReactionDialog
          open={picking}
          onOpenChange={setPicking}
          onReact={onReact}
        />
      )}
    </>
  )
}

// The text is as wide as the row, and a row in a run has no name line for the
// bar to sit over: the first line of its Markdown ends before the bar (four
// 32px buttons). The other lines run the full width. A list is a flex column,
// so there the room is in its first item.
const besideBar =
  "pointer-fine:[&>[data-slot=markdown]:first-child_:is([data-slot=markdown]>:first-child:not(ul,ol),[data-slot=markdown]>:is(ul,ol):first-child>li:first-child)]:before:float-right pointer-fine:[&>[data-slot=markdown]:first-child_:is([data-slot=markdown]>:first-child:not(ul,ol),[data-slot=markdown]>:is(ul,ol):first-child>li:first-child)]:before:h-lh pointer-fine:[&>[data-slot=markdown]:first-child_:is([data-slot=markdown]>:first-child:not(ul,ol),[data-slot=markdown]>:is(ul,ol):first-child>li:first-child)]:before:w-36"

/** How far a swipe goes before it counts, in px. */
const SWIPE = 56

function MenuItems({ actions }: { actions: MessageAction[] }) {
  const plain = actions.filter((a) => !a.destructive)
  const risky = actions.filter((a) => a.destructive)
  return (
    <>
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
    </>
  )
}

// The bar sits half above its row, over the name line; in a run it sits lower,
// between the last line above and the second line of its own text. In the row under the pane's head there is
// no room above, so it slides down (sticky) inside a box that starts above
// the row and ends just below it: it is never cut. The row clips nothing (Safari
// would cut the bar at the row's corners); the list stops a swipe at its
// own edge. The row is above its neighbours while the bar shows, and a hidden
// bar takes no pointer, since it lies over the row before.
function MessageActions({
  grouped,
  actions,
  reactions,
  onReact,
}: {
  grouped: boolean
  actions: MessageAction[]
  reactions: Reaction[]
  onReact?: OnReact
}) {
  // For a mouse or a keyboard only: a touch screen never draws this bar
  // (pointer-coarse:hidden), a long press opens the same menu there.
  const quick = actions.filter((a) => !a.destructive && !a.menuOnly).slice(0, 2)
  // The menu holds what the bar does not; with nothing left there is none.
  const rest = actions.filter((a) => !quick.includes(a))
  // The menu hangs from the bar, not from its last button: the same right
  // edge and a gap below it.
  const bar = React.useRef<HTMLDivElement>(null)
  const button =
    "flex size-8 items-center justify-center rounded-control text-muted-foreground transition-colors duration-state outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 [&_svg]:size-4"
  return (
    <div
      className={cn(
        "pointer-events-none absolute right-2 -bottom-2 pointer-coarse:hidden",
        grouped ? "-top-2" : "-top-4"
      )}
    >
      <div
        data-slot="message-actions"
        ref={bar}
        // Hover is for a mouse only. On a touch screen a long press on the
        // message opens all of these actions in a menu (ContextMenu in
        // Message), so nothing here is out of reach.
        className={cn(
          floatingClassName,
          "sticky top-0 flex items-center opacity-0 transition-opacity duration-state group-focus-within/message:pointer-events-auto group-focus-within/message:opacity-100 group-hover/message:pointer-events-auto group-hover/message:opacity-100 has-data-popup-open:pointer-events-auto has-data-popup-open:opacity-100"
        )}
      >
        {onReact && (
          <ReactionButton
            reactions={reactions}
            onReact={onReact}
            anchor={bar}
            className={button}
          />
        )}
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
        {rest.length > 0 && (
          <DropdownMenu>
            <DropdownMenuTrigger aria-label="更多動作" className={button}>
              <EllipsisIcon />
            </DropdownMenuTrigger>
            <DropdownMenuContent anchor={bar} align="end">
              <MenuItems actions={rest} />
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
    </div>
  )
}

/** Above the text of a reply: whose message it answers and how it starts.
 * Pressing it goes to that message. Two lines, cut at the pane's edge, on
 * the text's line height with no gap above: the avatar spans the name line
 * and the first line under it. */
function ReplyQuote({
  name,
  onSelect,
  children,
}: {
  /** Who wrote the original: a name, or a NameLine. */
  name: React.ReactNode
  onSelect?: () => void
  /** The start of the original, as plain text. */
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      data-slot="reply-quote"
      onClick={onSelect}
      className="mb-1 flex max-w-full min-w-0 flex-col self-start border-l-2 border-input px-2 text-left leading-read text-muted-foreground transition-colors duration-state outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:min-h-10"
    >
      <span className="max-w-full truncate font-medium">{name}</span>
      <span className="max-w-full truncate">{children}</span>
    </button>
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
  NewDivider,
  ReplyQuote,
  SystemLine,
  type Author,
  type MessageAction,
}
