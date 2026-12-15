"use client"

import * as React from "react"
import { EllipsisIcon, SmilePlusIcon } from "lucide-react"

import { EmojiPicker } from "@/components/emoji-picker"
import { cn } from "@/lib/utils"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { DropdownMenuItem } from "@/components/ui/dropdown-menu"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"

type Reaction = {
  emoji: string
  count: number
  /** The reader put it there too. */
  mine: boolean
  /** Names of the first who did, in order; the rest show as a number. */
  people: string[]
}
/** Adds the reader's own reaction, or takes it back. */
type OnReact = (emoji: string, on: boolean) => void

/** One tap away: the rest is in the picker. */
const quickEmoji = ["👍", "❤️", "😂", "🎉", "👀", "🙏"]

const isMine = (reactions: Reaction[], emoji: string) =>
  reactions.some((r) => r.emoji === emoji && r.mine)

/** The emoji on a message: a chip each, with how many. Pressing one joins in
 * or takes the reader's own back. Pointing at it, or a long press on a touch
 * screen, shows who. Without onReact they only show. */
function ReactionChips({
  reactions,
  onReact,
  className,
}: {
  reactions: Reaction[]
  onReact?: OnReact
  className?: string
}) {
  if (reactions.length === 0) return null
  return (
    <div
      data-slot="reactions"
      className={cn("mt-1 flex flex-wrap gap-2", className)}
    >
      {reactions.map((r) => (
        <Chip key={r.emoji} reaction={r} onReact={onReact} />
      ))}
    </div>
  )
}

/** A touch held this long shows who reacted instead of pressing. */
const HOLD = 500

function Chip({
  reaction: { emoji, count, mine, people },
  onReact,
}: {
  reaction: Reaction
  onReact?: OnReact
}) {
  const [open, setOpen] = React.useState(false)
  const timer = React.useRef<ReturnType<typeof setTimeout>>(undefined)
  const held = React.useRef(false)
  React.useEffect(() => () => clearTimeout(timer.current), [])
  // Shown by a long press, it stays after the finger leaves, so the names
  // can be read; the next touch anywhere closes it.
  React.useEffect(() => {
    if (!open) return
    const close = () => setOpen(false)
    document.addEventListener("touchstart", close, true)
    return () => document.removeEventListener("touchstart", close, true)
  }, [open])
  const rest = count - people.length
  const who = people.join("、") + (rest > 0 ? ` 還有 ${rest} 人` : "")
  return (
    <Tooltip open={open} onOpenChange={setOpen}>
      <TooltipTrigger
        closeOnClick={false}
        render={
          <button
            type="button"
            aria-pressed={mine}
            aria-disabled={!onReact}
            aria-label={`${emoji} ${count} 人`}
            // The message under it has its own long press and swipe.
            onTouchStart={(event) => {
              event.stopPropagation()
              held.current = false
              timer.current = setTimeout(() => {
                held.current = true
                setOpen(true)
              }, HOLD)
            }}
            onTouchMove={() => clearTimeout(timer.current)}
            onTouchEnd={() => clearTimeout(timer.current)}
            onTouchCancel={() => clearTimeout(timer.current)}
            onContextMenu={(event) => {
              event.preventDefault()
              event.stopPropagation()
            }}
            onClick={() => {
              if (held.current) held.current = false
              else onReact?.(emoji, !mine)
            }}
            className={cn(
              // 32px tall, 40px to touch: the margin around it is its own.
              "relative flex h-8 items-center gap-1 rounded-full border border-border px-3 tabular-nums transition-colors duration-state outline-none select-none after:absolute after:-inset-1 focus-visible:ring-3 focus-visible:ring-ring/50 pointer-fine:hover:bg-muted",
              mine &&
                "border-primary bg-primary/10 font-semibold text-primary pointer-fine:hover:bg-primary/20"
            )}
          />
        }
      >
        <span aria-hidden>{emoji}</span>
        <span aria-hidden>{count}</span>
      </TooltipTrigger>
      <TooltipContent className="wrap-anywhere">{who}</TooltipContent>
    </Tooltip>
  )
}

const quickButton =
  "flex size-10 items-center justify-center rounded-control text-title leading-none transition-colors duration-state outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 aria-pressed:bg-primary/10 [&_svg]:size-5 [&_svg]:text-muted-foreground"

/** The button that adds a reaction: it opens a row of common emoji, whose
 * last button turns into the whole picker in the same place. */
function ReactionButton({
  reactions = [],
  onReact,
  anchor,
  className,
}: {
  reactions?: Reaction[]
  onReact: OnReact
  /** The bar the button sits in: the row opens under all of it. */
  anchor?: React.ComponentProps<typeof PopoverContent>["anchor"]
  className?: string
}) {
  const [open, setOpen] = React.useState(false)
  const [all, setAll] = React.useState(false)
  const react = (emoji: string, on: boolean) => {
    onReact(emoji, on)
    setOpen(false)
  }
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (next) setAll(false)
      }}
    >
      <Tooltip>
        <TooltipTrigger
          render={<PopoverTrigger aria-label="加表情" className={className} />}
        >
          <SmilePlusIcon />
        </TooltipTrigger>
        <TooltipContent>加表情</TooltipContent>
      </Tooltip>
      <PopoverContent
        anchor={anchor}
        align="end"
        className={all ? "w-88" : "w-fit"}
      >
        {all ? (
          <EmojiPicker
            autoFocus
            className="h-96"
            onPick={(emoji) => react(emoji, true)}
          />
        ) : (
          <div className="flex">
            {quickEmoji.map((emoji) => {
              const mine = isMine(reactions, emoji)
              return (
                <button
                  key={emoji}
                  type="button"
                  aria-label={emoji}
                  aria-pressed={mine}
                  onClick={() => react(emoji, !mine)}
                  className={quickButton}
                >
                  {emoji}
                </button>
              )
            })}
            <button
              type="button"
              aria-label="更多表情"
              onClick={() => setAll(true)}
              className={quickButton}
            >
              <EllipsisIcon />
            </button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  )
}

/** The same row as the first line of a menu (a long press on a message).
 * onMore opens a ReactionDialog: the menu closes as it is pressed. */
function ReactionMenuRow({
  reactions = [],
  onReact,
  onMore,
}: {
  reactions?: Reaction[]
  onReact: OnReact
  onMore: () => void
}) {
  const item = "size-10 justify-center px-0 text-title leading-none"
  return (
    <div role="group" aria-label="加表情" className="flex">
      {quickEmoji.map((emoji) => {
        const mine = isMine(reactions, emoji)
        return (
          <DropdownMenuItem
            key={emoji}
            aria-label={mine ? `收回 ${emoji}` : emoji}
            onClick={() => onReact(emoji, !mine)}
            className={cn(item, mine && "bg-primary/10")}
          >
            {emoji}
          </DropdownMenuItem>
        )
      })}
      <DropdownMenuItem aria-label="更多表情" onClick={onMore} className={item}>
        <EllipsisIcon className="text-muted-foreground" />
      </DropdownMenuItem>
    </div>
  )
}

/** The whole picker as a dialog: a sheet from the bottom on a phone. */
function ReactionDialog({
  open,
  onOpenChange,
  onReact,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onReact: OnReact
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent sheet className="gap-4 md:h-144">
        <DialogTitle>加表情</DialogTitle>
        <EmojiPicker
          className="flex-1"
          onPick={(emoji) => {
            onReact(emoji, true)
            onOpenChange(false)
          }}
        />
      </DialogContent>
    </Dialog>
  )
}

export {
  ReactionButton,
  ReactionChips,
  ReactionDialog,
  ReactionMenuRow,
  type OnReact,
  type Reaction,
}
