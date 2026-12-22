"use client"

import {
  ListMusicIcon,
  MinusIcon,
  PauseIcon,
  PlayIcon,
  PlusIcon,
  SkipBackIcon,
  SkipForwardIcon,
} from "lucide-react"
import Link from "next/link"
import * as React from "react"

import { PlayerBar, PlayerBarRow } from "@/components/player-bar"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import type { nowPlaying } from "@/lib/actions/music"

import { autoplay, pause, previous, settings, skip, volume } from "./actions"
import { LikeButton } from "./like-button"
import { ListeningSwitch } from "./local-listening"
import { Lyrics } from "./lyrics"
import { ok } from "./ok"
import { addedLine, Cover, duration } from "./song"
import { usePosition } from "./use-position"

type Playing = Awaited<ReturnType<typeof nowPlaying.run>>

const stateLabel = {
  idle: null,
  loading: "載入中",
  playing: null,
  waiting: "門口播報中，等等接著播",
  error: "播放失敗",
} as const

// The lab's player in app-shell's dock: on every music page, and on every
// page for a member who turned that on, while a song is on. Everyone shares
// these controls.
export function MusicDock({
  playing,
  current,
  everywhere,
}: {
  playing: Playing
  current: NonNullable<Playing["current"]>
  /** The member's own choice to see the bar on every page. */
  everywhere: boolean
}) {
  const running = playing.state === "playing" && !playing.paused
  const total = current.track.durationS
  const live = !total
  const position = usePosition(
    `${current.id}:${playing.positionS}:${playing.state}:${playing.paused}`,
    playing.positionS,
    running
  )
  const note = !playing.online
    ? "播放器離線"
    : playing.paused
      ? (playing.error ?? "已暫停")
      : (playing.error ?? stateLabel[playing.state])
  const detail =
    note ??
    [current.track.artist, addedLine(current)].filter(Boolean).join("，")

  return (
    <PlayerBar
      cover={
        <Cover src={current.track.thumbnail} className="size-12 shrink-0" />
      }
      title={current.track.title}
      detail={detail || undefined}
      progress={
        live ? 100 : total ? Math.min(100, (position / total) * 100) : 0
      }
      end={
        <>
          <LikeButton videoId={current.track.videoId} liked={current.liked} />
          <Volume key={playing.volume} initial={playing.volume} />
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="接下來"
                  nativeButton={false}
                  render={<Link href="/music?open=queue#queue" />}
                />
              }
            >
              <ListMusicIcon />
            </TooltipTrigger>
            <TooltipContent>接下來</TooltipContent>
          </Tooltip>
        </>
      }
      panel={
        <div className="flex flex-col gap-1 md:grid md:grid-cols-2 md:gap-4">
          <Lyrics
            videoId={current.track.videoId}
            positionS={playing.positionS}
            running={running}
            className="h-40 py-12 md:h-full md:max-h-72 md:min-h-48"
          />
          <div className="flex flex-col gap-1">
            <div className="flex items-center justify-between gap-2 px-3 text-muted-foreground tabular-nums">
              <span>{total || live ? duration(position) : " "}</span>
              <span>{live ? "直播" : duration(total)}</span>
            </div>
            <div className="flex gap-2 p-1 md:hidden">
              <Button
                variant="outline"
                className="flex-1"
                onClick={async () => ok(await previous({}))}
              >
                <SkipBackIcon />
                上一首
              </Button>
              <LikeButton
                videoId={current.track.videoId}
                liked={current.liked}
              />
            </div>
            <div className="md:hidden">
              <PlayerBarRow label="音量">
                <Volume key={playing.volume} initial={playing.volume} />
              </PlayerBarRow>
            </div>
            <Autoplay on={playing.autoplay} />
            <ListeningSwitch playing={playing} />
            <Everywhere key={String(everywhere)} initial={everywhere} />
          </div>
        </div>
      }
    >
      <IconButton
        label="上一首"
        className="max-md:hidden"
        onClick={async () => ok(await previous({}))}
      >
        <SkipBackIcon />
      </IconButton>
      <IconButton
        label={playing.paused ? "繼續" : "暫停"}
        variant="default"
        className="rounded-full"
        onClick={async () => ok(await pause({ paused: !playing.paused }))}
      >
        {playing.paused ? <PlayIcon /> : <PauseIcon />}
      </IconButton>
      <IconButton
        label="跳過"
        onClick={async () => ok(await skip({ itemId: current.id }))}
      >
        <SkipForwardIcon />
      </IconButton>
    </PlayerBar>
  )
}

/** Also under an empty queue, where no bar holds it. */
export function Autoplay({ on }: { on: boolean }) {
  return (
    <PlayerBarRow label="自動推薦">
      <Switch
        aria-label="自動推薦"
        checked={on}
        onCheckedChange={async (next) => ok(await autoplay({ on: next }))}
      />
    </PlayerBarRow>
  )
}

function IconButton({
  label,
  variant = "ghost",
  className,
  onClick,
  children,
}: {
  label: string
  variant?: "ghost" | "default"
  className?: string
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant={variant}
            size="icon"
            aria-label={label}
            className={className}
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
    <>
      <IconButton label="小聲一點" onClick={() => change(-5)}>
        <MinusIcon />
      </IconButton>
      <span className="w-10 text-center tabular-nums">{level}</span>
      <IconButton label="大聲一點" onClick={() => change(5)}>
        <PlusIcon />
      </IconButton>
    </>
  )
}

// The member's own choice, saved on the server (set_music_settings), so
// every device of theirs follows it.
function Everywhere({ initial }: { initial: boolean }) {
  const [on, setOn] = React.useState(initial)
  return (
    <PlayerBarRow label="在每一頁顯示播放列">
      <Switch
        aria-label="在每一頁顯示播放列"
        checked={on}
        onCheckedChange={async (next) => {
          setOn(next)
          const result = await settings({ showEverywhere: next })
          if (!ok(result)) setOn(!next)
        }}
      />
    </PlayerBarRow>
  )
}
