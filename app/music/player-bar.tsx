"use client"

import {
  PauseIcon,
  PlayIcon,
  SkipBackIcon,
  SkipForwardIcon,
} from "lucide-react"
import * as React from "react"

import { Button } from "@/components/ui/button"
import { Progress } from "@/components/ui/progress"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import type { nowPlaying } from "@/lib/actions/music"

import { pause, previous, skip } from "./actions"
import { ok } from "./ok"
import { Cover } from "./song"

type Playing = Awaited<ReturnType<typeof nowPlaying.run>>

function IconButton({
  label,
  className,
  disabled,
  onClick,
  children,
}: {
  label: string
  className?: string
  disabled?: boolean
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="icon"
            aria-label={label}
            className={className}
            disabled={disabled}
            onClick={onClick}
          />
        }
      >
        {children}
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

// A short bar fixed at the bottom of every music page: the song, and
// previous, play or pause, skip. The same actions as the page used to call.
// On a phone, previous steps aside and the bar sits above the safe area.
export function PlayerBar({ playing }: { playing: Playing }) {
  const { current } = playing
  const running = !!current && playing.state === "playing" && !playing.paused
  const total = current?.track.durationS ?? null
  const live = !!current && !total
  return (
    <section
      aria-label="播放器"
      className="fixed inset-x-4 bottom-edge z-40 mx-auto flex max-w-2xl flex-col overflow-hidden rounded-control bg-overlay backdrop-blur-md"
    >
      <div className="flex items-center gap-3 p-2">
        <Cover
          src={current?.track.thumbnail ?? null}
          className="size-10 shrink-0"
        />
        <div className="flex min-w-0 flex-1 flex-col">
          <p className="truncate font-medium">
            {current?.track.title ?? "還沒有歌，點一首吧"}
          </p>
          <p className="truncate text-muted-foreground">
            {!playing.online ? "播放器離線" : (current?.track.artist ?? "")}
          </p>
        </div>
        <IconButton
          label="上一首"
          className="max-sm:hidden"
          onClick={async () => ok(await previous({}))}
        >
          <SkipBackIcon />
        </IconButton>
        <IconButton
          label={playing.paused ? "繼續" : "暫停"}
          disabled={!current}
          onClick={async () => ok(await pause({ paused: !playing.paused }))}
        >
          {playing.paused ? <PlayIcon /> : <PauseIcon />}
        </IconButton>
        <IconButton
          label="跳過"
          disabled={!current}
          onClick={async () =>
            current && ok(await skip({ itemId: current.id }))
          }
        >
          <SkipForwardIcon />
        </IconButton>
      </div>
      <Line
        key={`${current?.id}:${playing.positionS}:${playing.state}:${playing.paused}`}
        positionS={current ? playing.positionS : 0}
        running={running}
        total={total}
        live={live}
      />
    </section>
  )
}

// A thin line under the bar, keyed by the server's figure like the page's
// own progress: it counts on its own between refreshes.
function Line({
  positionS,
  running,
  total,
  live,
}: {
  positionS: number
  running: boolean
  total: number | null
  live: boolean
}) {
  const [from] = React.useState(() => Date.now())
  const [now, setNow] = React.useState(from)
  React.useEffect(() => {
    if (!running) return
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [running])
  const position = running
    ? positionS + Math.max(0, (now - from) / 1000)
    : positionS
  return (
    <Progress
      aria-label="播放進度"
      className="[&_[data-slot=progress-track]]:h-0.5"
      value={live ? 100 : total ? Math.min(100, (position / total) * 100) : 0}
    />
  )
}
