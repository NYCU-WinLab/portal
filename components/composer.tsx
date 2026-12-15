"use client"

import * as React from "react"
import { ArrowUpIcon } from "lucide-react"

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Badge } from "@/components/ui/badge"
import { Textarea } from "@/components/ui/textarea"
import { cn } from "@/lib/utils"

type Mentionable = {
  /** What @ inserts: an account or an agent's handle, without the @. */
  handle: string
  name: string
  image?: string | null
  /** An agent shows whose it is and the agent badge. */
  agent?: { owner: string }
}

// The box at the bottom of a conversation, as compact as Telegram's: one
// line that grows with the text (up to a few lines, then it scrolls), the
// send button inside it. Enter sends, Shift+Enter breaks the line; Enter
// that picks a character in an input method never sends. Typing @ opens a
// list of the people and agents who can be mentioned: arrows move, Enter or
// Tab picks, Escape closes. Files pasted into the box go to onFiles; the
// files waiting to be sent show above the box (files), and with ready the
// message may go with no text.
function Composer({
  placeholder,
  mentions = [],
  onSend,
  before,
  files,
  ready = false,
  busy = false,
  onFiles,
  disabled = false,
  maxLength = 5000,
  className,
}: {
  /** Names where it goes: the channel, the person or the thread. */
  placeholder: string
  mentions?: Mentionable[]
  /** Resolves true when sent; the text clears then, and stays on failure. */
  onSend: (body: string) => Promise<boolean>
  /** Left of the text: one icon button, such as a new thread (+). */
  before?: React.ReactNode
  /** Above the box: the files that go with the message. */
  files?: React.ReactNode
  /** Something besides text is ready to send (files): empty text may go. */
  ready?: boolean
  /** Not yet: files are still uploading. */
  busy?: boolean
  /** Files pasted into the box. */
  onFiles?: (files: File[]) => void
  disabled?: boolean
  maxLength?: number
  className?: string
}) {
  const [body, setBody] = React.useState("")
  const [pending, setPending] = React.useState(false)
  const [query, setQuery] = React.useState<string | null>(null)
  const [active, setActive] = React.useState(0)
  const ref = React.useRef<HTMLTextAreaElement>(null)
  const listId = React.useId()

  // Grow with the text; max-h caps it and the rest scrolls.
  React.useLayoutEffect(() => {
    const box = ref.current
    if (!box) return
    box.style.height = "auto"
    box.style.height = `${box.scrollHeight}px`
  }, [body])

  const found =
    query === null
      ? []
      : mentions
          .filter((m) =>
            [m.handle, m.name].some((s) =>
              s.toLowerCase().includes(query.toLowerCase())
            )
          )
          .slice(0, 6)
  const open = found.length > 0

  function track(text: string, caret: number) {
    const match = /(?:^|\s)@([^\s@]*)$/.exec(text.slice(0, caret))
    setQuery(match ? match[1] : null)
    setActive(0)
  }

  function pick(m: Mentionable) {
    const box = ref.current
    if (!box) return
    const caret = box.selectionStart
    const head = body.slice(0, caret).replace(/@[^\s@]*$/, `@${m.handle} `)
    const next = head + body.slice(caret)
    setBody(next)
    setQuery(null)
    requestAnimationFrame(() => {
      box.focus()
      box.setSelectionRange(head.length, head.length)
    })
  }

  async function send() {
    const text = body.trim()
    if ((!text && !ready) || pending || disabled || busy) return
    setPending(true)
    try {
      if (await onSend(text)) setBody("")
    } finally {
      setPending(false)
    }
  }

  return (
    <form
      data-slot="composer"
      className={cn("relative", className)}
      onSubmit={(event) => {
        event.preventDefault()
        void send()
      }}
    >
      {open && (
        <ul
          id={listId}
          role="listbox"
          aria-label="提到"
          className="absolute inset-x-0 bottom-full z-50 mb-2 flex flex-col rounded-menu border border-border bg-overlay p-1 shadow-lg backdrop-blur-md"
        >
          {found.map((m, index) => (
            <li
              key={m.handle}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={index === active}
              onMouseDown={(event) => {
                event.preventDefault()
                pick(m)
              }}
              onMouseEnter={() => setActive(index)}
              className={cn(
                "flex h-12 cursor-pointer items-center gap-3 rounded-control px-2",
                index === active && "bg-muted"
              )}
            >
              <Avatar>
                {m.image && <AvatarImage src={m.image} alt="" />}
                <AvatarFallback>{m.name.slice(0, 1)}</AvatarFallback>
              </Avatar>
              <span className="truncate font-medium">{m.name}</span>
              {m.agent ? (
                <>
                  <span className="truncate text-muted-foreground">
                    {m.agent.owner} 的 agent
                  </span>
                  <Badge variant="outline">agent</Badge>
                </>
              ) : (
                <span className="truncate text-muted-foreground">
                  @{m.handle}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {/* One rhythm on both sides: the box's edge to the + glyph equals the
          glyph to the text. Focus only darkens the border: this box is large,
          and a 3px ring around it outweighs every other field's focus. */}
      {files}
      <div className="flex items-end gap-1 rounded-menu border border-input p-1 transition-colors duration-state focus-within:border-ring dark:bg-input/30">
        {before}
        <Textarea
          ref={ref}
          rows={1}
          value={body}
          maxLength={maxLength}
          disabled={disabled}
          placeholder={placeholder}
          aria-label={placeholder}
          role="combobox"
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          aria-autocomplete="list"
          aria-activedescendant={open ? `${listId}-${active}` : undefined}
          onChange={(event) => {
            setBody(event.target.value)
            track(event.target.value, event.target.selectionStart)
          }}
          onSelect={(event) =>
            track(event.currentTarget.value, event.currentTarget.selectionStart)
          }
          onBlur={() => setQuery(null)}
          onPaste={(event) => {
            const pasted = Array.from(event.clipboardData.files)
            if (!onFiles || pasted.length === 0) return
            event.preventDefault()
            onFiles(pasted)
          }}
          onKeyDown={(event) => {
            const composing =
              event.nativeEvent.isComposing || event.keyCode === 229
            if (open) {
              if (
                !composing &&
                (event.key === "ArrowDown" || event.key === "ArrowUp")
              ) {
                event.preventDefault()
                const step = event.key === "ArrowDown" ? 1 : -1
                setActive((active + step + found.length) % found.length)
                return
              }
              if (event.key === "Tab" && !composing) {
                event.preventDefault()
                pick(found[active])
                return
              }
              if (event.key === "Escape" && !composing) {
                event.preventDefault()
                setQuery(null)
                return
              }
            }
            if (event.key === "Enter" && !composing) {
              if (open) {
                event.preventDefault()
                pick(found[active])
              } else if (!event.shiftKey) {
                event.preventDefault()
                void send()
              }
            }
          }}
          className={cn(
            "max-h-48 min-h-10 flex-1 resize-none border-0 bg-transparent focus-visible:ring-0 dark:bg-transparent",
            before && "pl-0"
          )}
        />
        {/* Quiet until this box has text: with a thread open beside the
            channel, only the composer being written in shows a primary
            button. */}
        <button
          type="submit"
          aria-label={pending ? "送出中" : "送出"}
          disabled={(!body.trim() && !ready) || pending || disabled || busy}
          className={cn(
            "flex size-10 shrink-0 items-center justify-center rounded-control transition-colors duration-state outline-none focus-visible:ring-3 focus-visible:ring-primary/50 [&_svg]:size-5",
            (body.trim() || ready) && !busy
              ? "bg-primary text-primary-foreground hover:bg-primary/90"
              : "bg-muted text-muted-foreground"
          )}
        >
          <ArrowUpIcon />
        </button>
      </div>
    </form>
  )
}

export { Composer, type Mentionable }
