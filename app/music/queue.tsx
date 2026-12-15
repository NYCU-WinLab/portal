"use client"

import { EllipsisIcon } from "lucide-react"
import * as React from "react"

import { ConfirmDialog } from "@/components/confirm-dialog"
import { EmptyState } from "@/components/empty-state"
import { SectionHeader } from "@/components/page-header"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import type { listQueue } from "@/lib/actions/music"
import { cn } from "@/lib/utils"

import { add, clear, next, remove } from "./actions"
import { LikeButton } from "./like-button"
import { ok } from "./ok"
import { addedAsLabel, addedLine, Cover, length } from "./song"

type Item = Awaited<ReturnType<typeof listQueue.run>>["items"][number]

/** Songs a narrow page shows before the expand button. */
const FEW = 3

// What plays next, in order, with who added each song. Beside the page it is
// whole; above the rows of a narrow one it starts with the first few.
export function Queue({
  items,
  opened = false,
}: {
  items: Item[]
  opened?: boolean
}) {
  const [open, setOpen] = React.useState(opened)
  return (
    <section
      id="queue"
      aria-label="接下來"
      className="flex scroll-mt-24 flex-col gap-4"
    >
      <SectionHeader
        title={`接下來 ${items.length ? items.length : ""}`}
        actions={
          <>
            {items.length > 0 && (
              <ConfirmDialog
                trigger={<Button variant="ghost">全部移除</Button>}
                title={`把 ${items.length} 首歌全部移出佇列？`}
                confirmLabel="全部移除"
                pendingLabel="移除中…"
                onConfirm={async () => {
                  ok(await clear({}))
                }}
              />
            )}
            {items.length > FEW && (
              <Button
                variant="ghost"
                className="lg:hidden"
                aria-expanded={open}
                onClick={() => setOpen(!open)}
              >
                {open ? "收起" : "全部"}
              </Button>
            )}
          </>
        }
      />
      {items.length ? (
        <ol className="flex flex-col">
          {items.map((item, i) => (
            <Row
              key={item.id}
              item={item}
              className={!open && i >= FEW ? "max-lg:hidden" : undefined}
            />
          ))}
        </ol>
      ) : (
        <EmptyState noun="排隊的歌" />
      )}
    </section>
  )
}

function Row({ item, className }: { item: Item; className?: string }) {
  return (
    <li
      className={cn(
        "flex items-center gap-4 border-b border-border py-3",
        className
      )}
    >
      <Cover src={item.track.thumbnail} className="size-12" />
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="truncate">{item.track.title}</span>
        <span className="truncate text-muted-foreground">
          {[item.track.artist, length(item.track.durationS)]
            .filter(Boolean)
            .join("，")}
        </span>
        <span className="flex flex-wrap items-center gap-2 text-muted-foreground">
          {item.addedAs !== "queue" && item.addedAs !== "auto" && (
            <Badge variant="muted">{addedAsLabel[item.addedAs]}</Badge>
          )}
          <span>{addedLine(item)}</span>
        </span>
      </div>
      <div className="flex shrink-0 gap-1">
        <LikeButton videoId={item.track.videoId} liked={item.liked} />
        <DropdownMenu>
          <DropdownMenuTrigger
            render={<Button variant="ghost" size="icon" aria-label="更多" />}
          >
            <EllipsisIcon />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem
              onClick={async () => ok(await next({ itemId: item.id }))}
            >
              下一首播
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={async () =>
                ok(await add({ videoId: item.track.videoId, as: "cut_in" }))
              }
            >
              插播
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={async () => ok(await remove({ itemId: item.id }))}
            >
              移出佇列
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </li>
  )
}
