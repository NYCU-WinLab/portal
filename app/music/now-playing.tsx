"use client"

import { MinusIcon, PlusIcon } from "lucide-react"
import * as React from "react"

import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import type { listQueue, nowPlaying } from "@/lib/actions/music"

import { autoplay, volume } from "./actions"
import { Lyrics } from "./lyrics"
import { LikeButton } from "./like-button"
import { LocalListening } from "./local-listening"
import { ok } from "./ok"

type Playing = Awaited<ReturnType<typeof nowPlaying.run>>
type Item = Awaited<ReturnType<typeof listQueue.run>>["items"][number]

// What the player bar leaves out: the lyrics and the controls everyone
// shares (like, volume, auto recommend, listening here).
export function NowPlaying({
  playing,
  upcoming,
}: {
  playing: Playing
  upcoming: Item[]
}) {
  const { current } = playing

  return (
    <section aria-label="正在播放" className="flex flex-col gap-6">
      <Lyrics
        videoId={current?.track.videoId ?? null}
        positionS={current ? playing.positionS : 0}
        running={!!current && playing.state === "playing" && !playing.paused}
      />

      <div className="flex flex-wrap items-center gap-3">
        {current && (
          <LikeButton videoId={current.track.videoId} liked={current.liked} />
        )}
        <Volume key={playing.volume} initial={playing.volume} />
        <label className="flex items-center gap-2">
          <Switch
            checked={playing.autoplay}
            onCheckedChange={async (on) => ok(await autoplay({ on }))}
          />
          自動推薦
        </label>
        <LocalListening playing={playing} upcoming={upcoming} />
      </div>
    </section>
  )
}

// Volume moves at once on the page and is sent after a pause in clicks.
// Keyed by the server's level, so another member's change shows here.
function Volume({ initial }: { initial: number }) {
  const [level, setLevel] = React.useState(initial)
  const timer = React.useRef<ReturnType<typeof setTimeout>>(undefined)
  // Clicks faster than a render each count: they step from the last level
  // asked for, not the one on screen.
  const latest = React.useRef(initial)
  const change = (delta: number) => {
    const next = Math.min(100, Math.max(0, latest.current + delta))
    latest.current = next
    setLevel(next)
    clearTimeout(timer.current)
    timer.current = setTimeout(async () => {
      ok(await volume({ volume: next }))
    }, 400)
  }
  return (
    <div className="flex items-center gap-1">
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              variant="ghost"
              size="icon"
              aria-label="小聲一點"
              onClick={() => change(-5)}
            />
          }
        >
          <MinusIcon />
        </TooltipTrigger>
        <TooltipContent>小聲一點</TooltipContent>
      </Tooltip>
      <span className="w-20 shrink-0 text-center tabular-nums">
        音量 {level}
      </span>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              variant="ghost"
              size="icon"
              aria-label="大聲一點"
              onClick={() => change(5)}
            />
          }
        >
          <PlusIcon />
        </TooltipTrigger>
        <TooltipContent>大聲一點</TooltipContent>
      </Tooltip>
    </div>
  )
}
