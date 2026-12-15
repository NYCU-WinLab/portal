"use client"

import * as React from "react"
import { SearchIcon } from "lucide-react"

import { cn } from "@/lib/utils"

type Emoji = { emoji: string; name: string; english: string; words: string }
type Group = { label: string; list: Emoji[] }

// The names and search words of every emoji are about 150 KB, so they load
// the first time a picker opens, once for the page.
let loading: Promise<Group[]> | undefined
const loadEmoji = () =>
  (loading ??= import("./emoji-data").then(
    ({ emojiGroups }) =>
      emojiGroups.map(({ label, emoji }) => ({
        label,
        list: emoji.split("\n").map((line) => {
          const [emoji, name, english, words] = line.split("|")
          return { emoji, name, english, words }
        }),
      })),
    (error) => {
      // A failed download is tried again the next time.
      loading = undefined
      throw error
    }
  ))

/** How well an emoji fits every word of a search: 0 named so, 1 in its name,
 * 2 only found by another word, null not at all. */
function fit(e: Emoji, query: string, words: string[]) {
  const name = e.name.toLowerCase()
  if (name === query || e.english === query) return 0
  if (words.every((w) => name.includes(w) || e.english.includes(w))) return 1
  const all = `${name} ${e.english} ${e.words}`
  return words.every((w) => all.includes(w)) ? 2 : null
}

/** The groups, or while searching one list with the best fit first. */
function search(groups: Group[], text: string): Group[] {
  const query = text.trim().toLowerCase()
  if (!query) return groups
  const words = query.split(/\s+/)
  const found = groups
    .flatMap((group) => group.list)
    .flatMap((e) => {
      const rank = fit(e, query, words)
      return rank === null ? [] : [{ e, rank }]
    })
    .sort((a, b) => a.rank - b.rank)
    .map(({ e }) => e)
  return found.length ? [{ label: "搜尋結果", list: found }] : []
}

const COLUMNS = 8
/** Cells drawn at first, and added each time the end comes near. */
const PAGE = 240

/** Every emoji, searched by its Chinese or English name. It has no surface
 * of its own: put it in a popover or a dialog. The focus stays in the search
 * field; the arrow keys walk the grid and Enter picks. */
function EmojiPicker({
  onPick,
  autoFocus = false,
  className,
}: {
  onPick: (emoji: string) => void
  /** Type at once. Not for a phone, where it brings up the keyboard. */
  autoFocus?: boolean
  className?: string
}) {
  const id = React.useId()
  const [groups, setGroups] = React.useState<Group[]>()
  const [failed, setFailed] = React.useState(false)
  const [query, setQuery] = React.useState("")
  const [active, setActive] = React.useState(-1)
  const [limit, setLimit] = React.useState(PAGE)
  const list = React.useRef<HTMLDivElement>(null)

  React.useEffect(() => {
    let here = true
    loadEmoji().then(
      (all) => here && setGroups(all),
      () => here && setFailed(true)
    )
    return () => {
      here = false
    }
  }, [])

  const found = React.useMemo(
    () => search(groups ?? [], query),
    [groups, query]
  )
  const starts: number[] = []
  let total = 0
  for (const group of found) {
    starts.push(total)
    total += group.list.length
  }
  const flat = found.flatMap((group) => group.list)

  // Each row of the grid as the positions in it: a group starts a new row.
  const rows = found.flatMap((group, g) =>
    Array.from({ length: Math.ceil(group.list.length / COLUMNS) }, (_, r) =>
      Array.from(
        { length: Math.min(COLUMNS, group.list.length - r * COLUMNS) },
        (_, c) => starts[g] + r * COLUMNS + c
      )
    )
  )
  function go(to: number) {
    const next = Math.max(0, Math.min(total - 1, to))
    setActive(next)
    if (next >= limit - COLUMNS) setLimit(next + PAGE)
    requestAnimationFrame(() =>
      list.current
        ?.querySelector(`[data-index="${next}"]`)
        ?.scrollIntoView({ block: "nearest" })
    )
  }
  function onKeyDown(event: React.KeyboardEvent) {
    // A Chinese input method is still composing: the keys are its own.
    // Safari marks the Enter that picks a candidate only by its keyCode.
    const composing = event.nativeEvent.isComposing || event.keyCode === 229
    if (composing || !total) return
    const row = rows.findIndex((r) => r.includes(active))
    const column = row < 0 ? 0 : rows[row].indexOf(active)
    const at = (r: number[]) => r[Math.min(column, r.length - 1)]
    if (event.key === "ArrowDown") {
      if (row < rows.length - 1) go(at(rows[row + 1]))
    } else if (event.key === "ArrowUp" && row >= 0) {
      if (row === 0) setActive(-1)
      else go(at(rows[row - 1]))
    } else if (event.key === "ArrowRight" && active >= 0) go(active + 1)
    else if (event.key === "ArrowLeft" && active >= 0) go(active - 1)
    else if (event.key === "Enter" && !composing) {
      const chosen = flat[active] ?? (query.trim() ? flat[0] : undefined)
      if (chosen) onPick(chosen.emoji)
    } else return
    event.preventDefault()
  }

  return (
    <div
      data-slot="emoji-picker"
      className={cn("flex min-h-0 flex-col gap-1", className)}
    >
      <div className="flex h-10 shrink-0 items-center gap-2 px-3 [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted-foreground">
        <SearchIcon />
        <input
          type="text"
          autoFocus={autoFocus}
          role="combobox"
          aria-expanded
          aria-controls={`${id}-list`}
          aria-activedescendant={active >= 0 ? `${id}-${active}` : undefined}
          aria-label="搜尋表情"
          placeholder="搜尋表情"
          autoComplete="off"
          enterKeyHint="done"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value)
            setActive(-1)
            setLimit(PAGE)
            list.current?.scrollTo({ top: 0 })
          }}
          onKeyDown={onKeyDown}
          className="w-full bg-transparent text-body outline-hidden placeholder:text-muted-foreground"
        />
      </div>
      <div
        ref={list}
        id={`${id}-list`}
        role="listbox"
        aria-label="表情"
        onScroll={({ currentTarget: el }) => {
          if (el.scrollHeight - el.scrollTop - el.clientHeight < 400)
            setLimit((now) => Math.min(Math.max(total, PAGE), now + PAGE))
        }}
        className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain border-t border-border pt-1"
      >
        {found.map((group, g) =>
          starts[g] >= limit ? null : (
            <div key={group.label} role="group" aria-label={group.label}>
              <div aria-hidden className="px-3 py-2 text-muted-foreground">
                {group.label}
              </div>
              <div className="grid grid-cols-8 justify-items-center">
                {group.list.slice(0, limit - starts[g]).map((e, i) => (
                  <Cell
                    key={e.emoji}
                    id={`${id}-${starts[g] + i}`}
                    index={starts[g] + i}
                    emoji={e.emoji}
                    name={e.name}
                    active={starts[g] + i === active}
                    onPick={onPick}
                  />
                ))}
              </div>
            </div>
          )
        )}
        {groups && total === 0 && (
          <p className="py-6 text-center text-muted-foreground">找不到</p>
        )}
        {failed && (
          <p className="py-6 text-center text-muted-foreground">載入失敗</p>
        )}
      </div>
    </div>
  )
}

const Cell = React.memo(function Cell({
  id,
  index,
  emoji,
  name,
  active,
  onPick,
}: {
  id: string
  index: number
  emoji: string
  name: string
  active: boolean
  onPick: (emoji: string) => void
}) {
  return (
    <button
      type="button"
      id={id}
      role="option"
      tabIndex={-1}
      aria-selected={active}
      aria-label={name}
      title={name}
      data-index={index}
      onClick={() => onPick(emoji)}
      className={cn(
        "flex size-10 items-center justify-center rounded-control text-title leading-none outline-none hover:bg-muted",
        active && "bg-muted"
      )}
    >
      {emoji}
    </button>
  )
})

export { EmojiPicker }
