import { EllipsisIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import type { listPlayed } from "@/lib/actions/music"

import { LikeButton } from "./like-button"
import { SongMenu } from "./shelves"
import { addedLine, Cover } from "./song"

export type Played = Awaited<ReturnType<typeof listPlayed.run>>["items"][number]

const time = new Intl.DateTimeFormat("zh-TW", {
  timeZone: "Asia/Taipei",
  month: "numeric",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
})

const ending: Partial<Record<Played["status"], string>> = {
  skipped: "跳過",
  removed: "移出",
}

// What played, newest first: who added each song, who skipped or removed it,
// and when.
export function PlayedList({ items }: { items: Played[] }) {
  return (
    <ol className="flex flex-col">
      {items.map((item) => {
        const how = ending[item.status]
        return (
          <li
            key={item.id}
            className="flex items-center gap-4 border-b border-border py-3"
          >
            <Cover src={item.track.thumbnail} className="size-12" />
            <div className="flex min-w-0 flex-1 flex-col">
              <span className="truncate">{item.track.title}</span>
              <span className="truncate text-muted-foreground">
                {addedLine(item)}
                {how && `，${item.endedBy ?? "播放器"} ${how}`}
              </span>
            </div>
            <span className="hidden shrink-0 text-muted-foreground tabular-nums sm:inline">
              {item.endedAt ? time.format(item.endedAt) : ""}
            </span>
            <LikeButton videoId={item.track.videoId} liked={item.liked} />
            <SongMenu
              videoId={item.track.videoId}
              liked={item.liked}
              align="end"
              trigger={
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-10"
                  aria-label="更多"
                />
              }
            >
              <EllipsisIcon />
            </SongMenu>
          </li>
        )
      })}
    </ol>
  )
}
