"use client"

import { ArrowDownIcon, ArrowUpIcon, FileIcon, FolderIcon } from "lucide-react"
import { useSearchParams } from "next/navigation"
import * as React from "react"

import { EmptyState } from "@/components/empty-state"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import type { CloudEntry } from "@/lib/nextcloud"
import { cn } from "@/lib/utils"

import {
  cached,
  forget,
  forgetAll,
  isFresh,
  type Listing,
  ListingError,
  load,
  prefetch,
  remember,
} from "./listings"

export const folderHref = (path: string) =>
  path === "/" ? "/cloud" : `/cloud?path=${encodeURIComponent(path)}`

/** "/a/b/" and "a//b" both become "/a/b", as on the server. */
const tidy = (path: string) => `/${path.split("/").filter(Boolean).join("/")}`

const parentOf = (path: string) => tidy(path.split("/").slice(0, -1).join("/"))

const clock = new Intl.DateTimeFormat("en-US", {
  timeZone: "Asia/Taipei",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
})

/** 2026/12/14 14:21 in Taipei, built from parts: the server and the browser
 * put different spaces between them, which would break hydration. */
function when(iso: string) {
  const part = Object.fromEntries(
    clock.formatToParts(new Date(iso)).map((p) => [p.type, p.value])
  )
  return `${part.year}/${part.month}/${part.day} ${part.hour}:${part.minute}`
}

/** 12 B, 240 KB, 3.2 MB, 1.5 GB. */
function bytes(size: number) {
  if (size < 1024) return `${size} B`
  const units = ["KB", "MB", "GB", "TB"]
  let value = size / 1024
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  return `${value < 10 ? value.toFixed(1).replace(/\.0$/, "") : Math.round(value)} ${units[unit]}`
}

/** The folders from the top down to path, each with its own link. */
function crumbs(path: string) {
  const parts = path.split("/").filter(Boolean)
  return [
    { name: "我的檔案", path: "/" },
    ...parts.map((name, i) => ({
      name,
      path: `/${parts.slice(0, i + 1).join("/")}`,
    })),
  ]
}

const ROW = "flex min-h-12 items-center gap-4 border-b py-2"
const SIZE = "hidden w-20 shrink-0 text-right whitespace-nowrap sm:block"
const TIME = "hidden w-36 shrink-0 text-right whitespace-nowrap md:block"

/** A plain left click; anything else (a new tab, a download) is the
 * browser's. */
const plainClick = (event: React.MouseEvent) =>
  event.button === 0 &&
  !event.metaKey &&
  !event.ctrlKey &&
  !event.shiftKey &&
  !event.altKey

function Crumbs({
  path,
  onOpen,
  onAhead,
}: {
  path: string
  onOpen?: (path: string) => (event: React.MouseEvent) => void
  onAhead?: (path: string) => React.HTMLAttributes<HTMLAnchorElement>
}) {
  const trail = crumbs(path)
  return (
    <nav aria-label="路徑" className="flex flex-wrap items-center gap-1">
      {trail.map((crumb, i) => (
        <span key={crumb.path} className="flex items-center gap-1">
          {i > 0 && <span className="text-muted-foreground">/</span>}
          {i === trail.length - 1 ? (
            <span aria-current="page" className="font-medium">
              {crumb.name}
            </span>
          ) : (
            <a
              href={folderHref(crumb.path)}
              onClick={onOpen?.(crumb.path)}
              {...onAhead?.(crumb.path)}
              className="text-muted-foreground hover:text-foreground"
            >
              {crumb.name}
            </a>
          )}
        </span>
      ))}
    </nav>
  )
}

/** Placeholder rows as tall as the real ones, so nothing moves when the
 * listing arrives. */
function SkeletonRows() {
  return (
    <ul aria-busy aria-label="載入中" className="flex flex-col border-t">
      {["w-2/5", "w-3/5", "w-1/2", "w-2/3", "w-2/5", "w-1/2"].map(
        (width, i) => (
          <li key={i} className={ROW}>
            <Skeleton className="size-4 shrink-0" />
            <div className="flex min-w-0 flex-1 flex-col">
              <Skeleton className={cn("my-1 h-4", width)} />
              <Skeleton className="my-1 h-4 w-32 sm:hidden" />
            </div>
            <div className={SIZE}>
              <Skeleton className="ml-auto h-4 w-12" />
            </div>
            <div className={TIME}>
              <Skeleton className="ml-auto h-4 w-32" />
            </div>
          </li>
        )
      )}
    </ul>
  )
}

/** What the page shows while the server reads the first folder. */
export function CloudSkeleton({ path }: { path: string }) {
  return (
    <div className="flex flex-col gap-6">
      <Crumbs path={tidy(path)} />
      <div>
        <SortHeader sort={{ key: "name", desc: false }} />
        <SkeletonRows />
      </div>
    </div>
  )
}

type SortKey = "name" | "size" | "modified"
type Sort = { key: SortKey; desc: boolean }

const byName = (a: CloudEntry, b: CloudEntry) =>
  a.name.localeCompare(b.name, "zh-Hant")

/** Folders first, then files; each by the chosen column, then by name. */
function sorted(entries: CloudEntry[], sort: Sort) {
  const sign = sort.desc ? -1 : 1
  const compare = (a: CloudEntry, b: CloudEntry) =>
    sort.key === "size"
      ? a.size - b.size
      : sort.key === "modified"
        ? a.modified.localeCompare(b.modified)
        : 0
  return [...entries].sort(
    (a, b) =>
      Number(b.folder) - Number(a.folder) ||
      sign * (compare(a, b) || byName(a, b))
  )
}

function SortHeader({
  sort,
  onSort,
}: {
  sort: Sort
  /** Without it (the first load) the header only holds its place. */
  onSort?: (key: SortKey) => void
}) {
  const column = (key: SortKey, label: string, className: string) => {
    const Arrow = sort.desc ? ArrowDownIcon : ArrowUpIcon
    return (
      <span className={className}>
        <button
          type="button"
          onClick={() => onSort?.(key)}
          disabled={!onSort}
          className={cn(
            "inline-flex items-center gap-1 hover:text-foreground",
            sort.key === key && "text-foreground"
          )}
        >
          {label}
          {sort.key === key && <Arrow className="size-3" aria-hidden />}
          <span className="sr-only">
            {sort.key === key ? (sort.desc ? "，由大到小" : "，由小到大") : ""}
          </span>
        </button>
      </span>
    )
  }
  return (
    <div className="hidden items-center gap-4 pb-2 text-muted-foreground sm:flex">
      {column("name", "名稱", "flex-1 pl-8")}
      {column("size", "大小", cn(SIZE, "flex justify-end"))}
      {column("modified", "修改時間", cn(TIME, "md:flex md:justify-end"))}
    </div>
  )
}

/** The member's files, one folder at a time. A folder click changes the
 * URL and the path at once; the rows come from this tab's listings, or
 * skeleton rows stand in until the portal answers. */
export function CloudBrowser({
  member,
  path: served,
  entries: servedEntries,
}: {
  /** The signed-in member: listings are kept per member. */
  member: string
  /** The folder the server read for this page load, and its entries. */
  path: string
  entries: CloudEntry[]
}) {
  const params = useSearchParams()
  const path = tidy(params.get("path") ?? "/")

  // Take every listing the server sends (a page load, a live refresh)
  // before reading the folder below.
  React.useMemo(
    () => remember(member, served, servedEntries),
    [member, served, servedEntries]
  )

  const [, rerender] = React.useReducer((n: number) => n + 1, 0)
  const [failure, setFailure] = React.useState<{
    path: string
    error: ListingError
  } | null>(null)
  const [attempt, setAttempt] = React.useState(0)
  const [sort, setSort] = React.useState<Sort>({ key: "name", desc: false })
  const [downloading, setDownloading] = React.useState<string | null>(null)
  const listRef = React.useRef<HTMLUListElement>(null)

  const listing: Listing | undefined = cached(member, path)
  const error = failure?.path === path ? failure.error : null

  // Read the folder on every visit unless it was just read; a change shows
  // when it arrives. Then fetch the parent ahead for the way back.
  React.useEffect(() => {
    let live = true
    const known = cached(member, path)
    const fresh = known && isFresh(known) && attempt === 0
    const done = fresh ? Promise.resolve(known) : load(member, path)
    done.then(
      (next) => {
        if (!live) return
        setFailure(null)
        if (next !== known) rerender()
        if (path !== "/") prefetch(member, parentOf(path))
      },
      (error: unknown) => {
        if (!live) return
        const failed =
          error instanceof ListingError
            ? error
            : new ListingError("Nextcloud 暫時連不上", { transient: true })
        // A quiet refresh that Nextcloud or the network missed keeps the
        // rows; a folder that is gone, an ended link or session does not.
        if (known && failed.transient) return
        if (failed.relink || failed.reload) forgetAll()
        else forget(member, path)
        setFailure({ path, error: failed })
      }
    )
    return () => {
      live = false
    }
  }, [member, path, attempt])

  const open = React.useCallback((to: string) => {
    window.history.pushState(null, "", folderHref(to))
    window.scrollTo(0, 0)
  }, [])

  // Opened from the keyboard: the first row of the new folder takes focus,
  // so the arrows keep working.
  const focusFirst = React.useRef(false)
  React.useEffect(() => {
    if (!focusFirst.current || !listing) return
    focusFirst.current = false
    listRef.current?.querySelector<HTMLElement>("[data-cloud-row]")?.focus()
  }, [path, listing])

  const onOpen = (to: string) => (event: React.MouseEvent) => {
    if (!plainClick(event)) return
    event.preventDefault()
    // detail 0: Enter on a focused link, not a pointer click.
    focusFirst.current = event.detail === 0
    open(to)
  }

  // Hover for a moment, a touch or keyboard focus fetches the folder ahead.
  const hoverTimer = React.useRef<number | undefined>(undefined)
  const onAhead = (to: string) => ({
    onPointerEnter: () => {
      window.clearTimeout(hoverTimer.current)
      hoverTimer.current = window.setTimeout(() => prefetch(member, to), 80)
    },
    onPointerLeave: () => window.clearTimeout(hoverTimer.current),
    onTouchStart: () => prefetch(member, to),
    onFocus: () => prefetch(member, to),
  })

  // Backspace goes up a folder, unless the member is typing somewhere; an
  // arrow with nothing focused picks the first or last row.
  React.useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return
      const target = event.target as HTMLElement | null
      if (
        target?.closest(
          "input, textarea, select, [contenteditable], [role=dialog]"
        )
      )
        return
      if (event.key === "Backspace" && path !== "/") {
        event.preventDefault()
        focusFirst.current = true
        open(parentOf(path))
        return
      }
      const idle = !target || target === document.body
      if (idle && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
        const rows =
          listRef.current?.querySelectorAll<HTMLElement>("[data-cloud-row]")
        const row =
          event.key === "ArrowDown" ? rows?.[0] : rows?.[rows.length - 1]
        if (!row) return
        event.preventDefault()
        row.focus()
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [path, open])

  // Up and down arrows move between rows; Enter opens the row (a link).
  const onListKey = (event: React.KeyboardEvent) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return
    const rows = Array.from(
      listRef.current?.querySelectorAll<HTMLElement>("[data-cloud-row]") ?? []
    )
    const at = rows.indexOf(document.activeElement as HTMLElement)
    const next = event.key === "ArrowDown" ? at + 1 : at - 1
    if (next < 0 || next >= rows.length) return
    event.preventDefault()
    rows[next]?.focus()
  }

  const onSort = (key: SortKey) =>
    setSort((sort) =>
      sort.key === key
        ? { key, desc: !sort.desc }
        : { key, desc: key !== "name" }
    )

  const onDownload = (entry: CloudEntry) => {
    setDownloading(entry.path)
    window.setTimeout(
      () => setDownloading((now) => (now === entry.path ? null : now)),
      4000
    )
  }

  let body: React.ReactNode
  if (listing) {
    body =
      listing.entries.length === 0 ? (
        <EmptyState noun="檔案" />
      ) : (
        <div onKeyDown={onListKey}>
          <SortHeader sort={sort} onSort={onSort} />
          <ul ref={listRef} className="flex flex-col border-t">
            {sorted(listing.entries, sort).map((entry) => {
              const Icon = entry.folder ? FolderIcon : FileIcon
              const started = downloading === entry.path
              const size = started
                ? "開始下載"
                : entry.folder
                  ? ""
                  : bytes(entry.size)
              const content = (
                <>
                  <Icon className="size-4 shrink-0 text-muted-foreground" />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate">{entry.name}</span>
                    <span className="text-muted-foreground tabular-nums sm:hidden">
                      {[size || null, when(entry.modified)]
                        .filter(Boolean)
                        .join("，")}
                    </span>
                  </span>
                  <span
                    className={cn(SIZE, "text-muted-foreground tabular-nums")}
                  >
                    {size}
                  </span>
                  <span
                    className={cn(TIME, "text-muted-foreground tabular-nums")}
                  >
                    {when(entry.modified)}
                  </span>
                </>
              )
              const row = cn(
                ROW,
                "hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none"
              )
              return (
                <li key={entry.path}>
                  {entry.folder ? (
                    <a
                      data-cloud-row
                      href={folderHref(entry.path)}
                      onClick={onOpen(entry.path)}
                      {...onAhead(entry.path)}
                      className={row}
                    >
                      {content}
                    </a>
                  ) : (
                    <a
                      data-cloud-row
                      href={`/cloud/download?path=${encodeURIComponent(entry.path)}`}
                      download={entry.name}
                      onClick={() => onDownload(entry)}
                      aria-busy={started || undefined}
                      className={row}
                    >
                      {content}
                    </a>
                  )}
                </li>
              )
            })}
          </ul>
        </div>
      )
  } else if (error) {
    body = (
      <div className="flex flex-col items-start gap-4 py-6">
        <p className="text-destructive">{error.message}</p>
        {error.relink ? (
          <Button render={<a href="/cloud/connect" />}>
            重新連結 Nextcloud
          </Button>
        ) : error.reload ? (
          <Button onClick={() => window.location.reload()}>重新整理</Button>
        ) : (
          <Button
            variant="outline"
            onClick={() => {
              setFailure(null)
              setAttempt((n) => n + 1)
            }}
          >
            重試
          </Button>
        )}
      </div>
    )
  } else {
    body = (
      <div>
        <SortHeader sort={sort} />
        <SkeletonRows />
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-6">
      <Crumbs path={path} onOpen={onOpen} onAhead={onAhead} />
      {body}
    </div>
  )
}
