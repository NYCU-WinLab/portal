"use client"

import * as React from "react"
import Link from "next/link"
import {
  CheckIcon,
  FileArchiveIcon,
  FileIcon,
  FileTextIcon,
  FilmIcon,
  FolderIcon,
  ImageIcon,
  MusicIcon,
  PresentationIcon,
  SheetIcon,
} from "lucide-react"

import { cn } from "@/lib/utils"

const kinds: [RegExp, typeof FileIcon][] = [
  [/\.(png|jpe?g|gif|webp|avif|heic|svg|bmp|tiff?)$/i, ImageIcon],
  [/\.(mp4|mov|webm|mkv|avi|m4v)$/i, FilmIcon],
  [/\.(mp3|wav|m4a|flac|ogg|aac)$/i, MusicIcon],
  [/\.(zip|tar|t?gz|7z|rar|xz|zst|bz2)$/i, FileArchiveIcon],
  [/\.(pptx?|key|odp)$/i, PresentationIcon],
  [/\.(xlsx?|csv|tsv|numbers|ods)$/i, SheetIcon],
  [/\.(pdf|docx?|txt|md|tex|pages|odt|rtf)$/i, FileTextIcon],
]

/** The icon of a file, from the ending of its name. */
function fileIcon(name: string) {
  return kinds.find(([ending]) => ending.test(name))?.[1] ?? FileIcon
}

// Files and folders as rows: an icon, the name, then who, how large and when
// in columns that line up; on a phone those go under the name. The whole row
// opens the thing, the actions at its end keep their own presses. With
// checked the row is a choice instead, and a check stands at its end.
function FileList({ className, ...props }: React.ComponentProps<"ul">) {
  return (
    <ul
      data-slot="file-list"
      className={cn("flex stagger-rise flex-col", className)}
      {...props}
    />
  )
}

function FileRow({
  name,
  folder = false,
  thumb,
  mark,
  by,
  excerpt,
  size,
  time,
  href,
  prefetch,
  onPress,
  checked,
  current = false,
  actions,
  className,
}: {
  name: string
  folder?: boolean
  /** A small picture of it, instead of the icon. */
  thumb?: string
  /** A 16px icon after the name, with its own label: shared. */
  mark?: React.ReactNode
  /** Whose it is, or who put it there. */
  by?: string
  /** The words around a hit inside the file, under the name. */
  excerpt?: string
  size?: string
  time?: string
  /** Where the row leads; without it onPress is what a press does. */
  href?: string
  /** Off for a link to a route handler, such as a download. */
  prefetch?: boolean
  onPress?: () => void
  /** Makes the row a choice. */
  checked?: boolean
  /** What the panel beside the list is about. */
  current?: boolean
  /** At the end: a RowMenu. */
  actions?: React.ReactNode
  className?: string
}) {
  const facts = [by, size, time].filter(Boolean).join("，")
  const trigger =
    "absolute inset-0 rounded-control outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset"
  const fact = "hidden shrink-0 truncate text-muted-foreground tabular-nums"
  return (
    <li
      data-slot="file-row"
      data-name={name}
      className={cn(
        "relative flex min-h-14 items-center gap-4 border-b border-border transition-colors duration-state",
        (href || onPress) && "hover:bg-muted/50",
        className
      )}
    >
      {href ? (
        <Link
          href={href}
          prefetch={prefetch}
          aria-label={name}
          aria-current={current || undefined}
          className={trigger}
        />
      ) : (
        onPress && (
          <button
            type="button"
            aria-label={name}
            aria-pressed={checked}
            onClick={onPress}
            className={trigger}
          />
        )
      )}
      {thumb ? (
        // eslint-disable-next-line @next/next/no-img-element -- behind the app's own session
        <img
          src={thumb}
          alt=""
          loading="lazy"
          className="pointer-events-none size-5 shrink-0 object-cover"
        />
      ) : (
        React.createElement(folder ? FolderIcon : fileIcon(name), {
          "aria-hidden": true,
          className:
            "pointer-events-none size-5 shrink-0 text-muted-foreground",
        })
      )}
      <span className="pointer-events-none flex min-w-0 flex-1 flex-col">
        <span className="flex min-w-0 items-center gap-2">
          <span className={cn("truncate", current && "font-semibold")}>
            {name}
          </span>
          {mark && (
            <span className="shrink-0 text-muted-foreground [&_svg]:size-4">
              {mark}
            </span>
          )}
        </span>
        {excerpt && (
          <span className="truncate text-muted-foreground">{excerpt}</span>
        )}
        {facts && (
          <span className="truncate text-muted-foreground tabular-nums sm:hidden">
            {facts}
          </span>
        )}
      </span>
      {by !== undefined && (
        <span className={cn(fact, "pointer-events-none w-24 xl:block")}>
          {by}
        </span>
      )}
      <span
        className={cn(fact, "pointer-events-none w-20 text-right sm:block")}
      >
        {size}
      </span>
      <span
        className={cn(fact, "pointer-events-none w-28 text-right sm:block")}
      >
        {time}
      </span>
      {checked !== undefined && (
        <CheckIcon
          aria-hidden
          className={cn(
            "pointer-events-none size-4 shrink-0",
            !checked && "invisible"
          )}
        />
      )}
      {actions && <span className="relative shrink-0">{actions}</span>}
    </li>
  )
}

export { fileIcon, FileList, FileRow }
