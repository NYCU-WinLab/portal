"use client"

import * as React from "react"
import { ArrowUpIcon, PlusIcon, ReplyIcon, XIcon } from "lucide-react"

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Textarea } from "@/components/ui/textarea"
import { NameLine } from "@/components/name-line"
import { floatingClassName } from "@/lib/floating"
import { cn } from "@/lib/utils"

/** One entry of the + menu. onSelect may open the caller's own dialog or
 * picker (keep its open state outside the composer). */
type ComposerMenuItem = {
  label: string
  icon: React.ReactNode
  onSelect: () => void
}

type Mentionable = {
  /** What @ inserts: an account or an agent's handle, without the @. */
  handle: string
  name: string
  image?: string | null
  /** The name behind a nickname: shown muted after it. */
  original?: string | null
  /** An agent shows whose it is. */
  agent?: { owner: string }
}

const neverChanges = () => () => {}

// Storage can be off or full: the text then lives as long as the page.
function readDraft(key: string | undefined) {
  try {
    return (key && sessionStorage.getItem(key)) || ""
  } catch {
    return ""
  }
}

function writeDraft(key: string | undefined, text: string) {
  if (!key) return
  try {
    if (text) sessionStorage.setItem(key, text)
    else sessionStorage.removeItem(key)
  } catch {}
}

// The box at the bottom of a conversation, as compact as Telegram's: one
// line that grows with the text (up to a few lines, then it scrolls), the
// send button inside it. Enter sends, Shift+Enter breaks the line; Enter
// that picks a character in an input method never sends. Typing @ opens a
// list of the people and agents who can be mentioned: arrows move, Enter or
// Tab picks, Escape closes. Files pasted into the box or dropped on it go
// to onFiles; the files waiting to be sent show above the box (files), and
// with ready the message may go with no text. The + at the left opens the
// menu: one item per thing to add (a task, photos and files, ...), each an
// icon, a label and onSelect, which may open the caller's own dialog. A
// reply shows whose message it answers above the box (replyTo); Escape or
// its X drops it.
function Composer({
  placeholder,
  mentions = [],
  onSend,
  menu = [],
  before,
  files,
  replyTo,
  ready = false,
  busy = false,
  onFiles,
  draft,
  disabled = false,
  maxLength = 5000,
  className,
}: {
  /** Names where it goes: the channel or the person. */
  placeholder: string
  mentions?: Mentionable[]
  /** Resolves true when sent; the text clears then, and stays on failure. */
  onSend: (body: string) => Promise<boolean>
  /** The + menu at the left: what can be added besides text. Empty, no +. */
  menu?: ComposerMenuItem[]
  /** Left of the text instead of the + menu: one icon button. */
  before?: React.ReactNode
  /** Above the box: the files that go with the message. */
  files?: React.ReactNode
  /** The message being answered, above the box until sent or cancelled.
   * A new id puts the caret in the box. */
  replyTo?: { id: string; name: string; text: string; onCancel: () => void }
  /** Something besides text is ready to send (files): empty text may go. */
  ready?: boolean
  /** Not yet: files are still uploading. */
  busy?: boolean
  /** Files pasted into the box or dropped on it. */
  onFiles?: (files: File[]) => void
  /** Names this conversation's unsent text. It is kept in this tab under the
   * name, so it is back after a reload or a visit elsewhere. Put the member
   * in the name, and use it as key too when one box serves several. */
  draft?: string
  disabled?: boolean
  maxLength?: number
  className?: string
}) {
  // Text kept from before, until something is typed here.
  const kept = draft && `composer:${draft}`
  const draftText = React.useSyncExternalStore(
    neverChanges,
    () => readDraft(kept),
    () => ""
  )
  const [text, setText] = React.useState<string | null>(null)
  const body = text ?? draftText
  function setBody(next: string) {
    setText(next)
    writeDraft(kept, next)
  }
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

  // Choosing to reply is the start of typing.
  const replyId = replyTo?.id
  React.useEffect(() => {
    if (replyId) ref.current?.focus()
  }, [replyId])

  const found =
    query === null
      ? []
      : mentions
          .filter((m) =>
            [m.handle, m.name, m.original ?? ""].some((s) =>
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
      onDragOver={(event) => {
        if (onFiles && event.dataTransfer.types.includes("Files"))
          event.preventDefault()
      }}
      onDrop={(event) => {
        const dropped = Array.from(event.dataTransfer.files)
        if (!onFiles || dropped.length === 0) return
        event.preventDefault()
        onFiles(dropped)
      }}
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
          className={cn(
            floatingClassName,
            "absolute inset-x-0 bottom-full z-50 mb-2 flex flex-col"
          )}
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
              <NameLine
                name={m.name}
                original={m.original}
                owner={m.agent?.owner}
                note={m.agent ? undefined : `@${m.handle}`}
                className="font-medium"
              />
            </li>
          ))}
        </ul>
      )}
      {replyTo && (
        <div
          data-slot="composer-reply"
          className="flex items-center gap-3 pt-2 pb-1 pl-3"
        >
          <ReplyIcon
            aria-hidden
            className="size-5 shrink-0 text-muted-foreground"
          />
          <div className="flex min-w-0 flex-1 flex-col">
            <span className="truncate font-medium">回覆 {replyTo.name}</span>
            <span className="truncate text-muted-foreground">
              {replyTo.text}
            </span>
          </div>
          <button
            type="button"
            aria-label="取消回覆"
            onClick={replyTo.onCancel}
            className="flex size-10 shrink-0 items-center justify-center rounded-control text-muted-foreground transition-colors duration-state outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 [&_svg]:size-4"
          >
            <XIcon />
          </button>
        </div>
      )}
      {files}
      {/* One rhythm on both sides: the box's edge to the + glyph equals the
          glyph to the text. Focus only darkens the border: this box is large,
          and a 3px ring around it outweighs every other field's focus. */}
      <div className="flex items-end gap-1 rounded-menu border border-input p-1 transition-colors duration-state focus-within:border-ring dark:bg-input/30">
        {menu.length > 0 ? <ComposerMenu items={menu} /> : before}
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
            if (event.key === "Escape" && !composing && replyTo) {
              event.preventDefault()
              replyTo.onCancel()
              return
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
            (before || menu.length > 0) && "pl-0"
          )}
        />
        {/* Quiet until there is something to send. */}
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

// Above the box on every screen, starting at the +; a phone shows it as a
// small panel over the text, like Telegram's attach menu.
function ComposerMenu({ items }: { items: ComposerMenuItem[] }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label="新增"
        className="flex size-10 shrink-0 items-center justify-center rounded-control text-muted-foreground transition-colors duration-state outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 data-popup-open:bg-muted data-popup-open:text-foreground [&_svg]:size-5"
      >
        <PlusIcon />
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" sideOffset={8}>
        {items.map((item) => (
          <DropdownMenuItem key={item.label} onClick={item.onSelect}>
            {item.icon}
            {item.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export { Composer, type ComposerMenuItem, type Mentionable }
