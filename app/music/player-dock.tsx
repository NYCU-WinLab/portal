"use client"

import {
  ListMusicIcon,
  PauseIcon,
  PlayIcon,
  SkipBackIcon,
  SkipForwardIcon,
} from "lucide-react"
import Link from "next/link"
import * as React from "react"

import {
  PlayerBar,
  PlayerBarRow,
  PlayerBarVolume,
  PlayerBarVolumePanel,
} from "@/components/player-bar"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"

import { settings } from "./actions"
import { type Controls, useControls } from "./controls"
import type { Snapshot } from "./controls-state"
import { LikeButton } from "./like-button"
import { ListeningSwitch } from "./local-listening"
import { Lyrics } from "./lyrics"
import { ok } from "./ok"
import { addedLine, Cover, duration } from "./song"
import { usePosition } from "./use-position"

const stateLabel = {
  idle: null,
  loading: "載入中",
  playing: null,
  waiting: "門口播報中，等等接著播",
  error: "播放失敗",
} as const

// The lab's player in app-shell's dock: on every music page, and on every
// page for a member who turned that on, while a song is on. Everyone shares
// these controls. What it shows is what the member pressed, at once
// (controls.ts); the sound follows.
export function MusicDock({
  snapshot,
  everywhere,
}: {
  snapshot: Snapshot
  /** The member's own choice to see the bar on every page. */
  everywhere: boolean
}) {
  const controls = useControls(snapshot)
  const { current } = controls.playing
  if (!current) return null
  return <Bar controls={controls} current={current} everywhere={everywhere} />
}

/** Shown after a word would only flash by. */
const LOADING_AFTER_MS = 2000

function Bar({
  controls,
  current,
  everywhere,
}: {
  controls: Controls
  current: NonNullable<Snapshot["playing"]["current"]>
  everywhere: boolean
}) {
  const { playing, behind } = controls
  const running = playing.state === "playing" && !playing.paused
  const total = current.track.durationS
  const live = !total
  const position = usePosition(
    `${current.id}:${playing.positionS}:${playing.state}:${playing.paused}`,
    playing.positionS,
    running
  )
  const slow = useLate(playing.state === "loading", LOADING_AFTER_MS)
  const state = playing.state === "loading" && !slow ? "playing" : playing.state
  const note = !playing.online
    ? "播放器離線"
    : playing.paused
      ? (playing.error ?? "已暫停")
      : (playing.error ?? stateLabel[state])
  const { artist } = current.track
  const added = addedLine(current)
  // A phone's bar keeps the room for the song; its panel says who added it.
  const detail =
    note ??
    (artist ? (
      <>
        {artist}
        {added && <span className="max-md:hidden">，{added}</span>}
      </>
    ) : (
      added
    ))

  const volume = {
    level: playing.volume,
    onChange: controls.setVolume,
    onMute: controls.toggleMute,
  }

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
          <PlayerBarVolume {...volume} className="w-36" />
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
              <span className="min-w-0 truncate md:hidden">{added}</span>
              <span>{live ? "直播" : duration(total)}</span>
            </div>
            <div className="flex gap-2 p-1 md:hidden">
              <Button
                variant="outline"
                className="flex-1"
                onClick={controls.previous}
              >
                <SkipBackIcon />
                上一首
              </Button>
              <LikeButton
                videoId={current.track.videoId}
                liked={current.liked}
              />
            </div>
            <Autoplay on={playing.autoplay} onChange={controls.setAutoplay} />
            <ListeningSwitch playing={playing} />
            <Everywhere key={String(everywhere)} initial={everywhere} />
          </div>
        </div>
      }
    >
      <IconButton
        label="上一首"
        className="max-md:hidden"
        onClick={controls.previous}
      >
        <SkipBackIcon />
      </IconButton>
      <IconButton
        label={playing.paused ? "繼續" : "暫停"}
        variant="default"
        className={cn(
          "rounded-full",
          // The room has not caught up yet: a soft pulse, once it takes long
          // enough to notice.
          behind && "animate-pulse [animation-delay:400ms]"
        )}
        busy={behind}
        onClick={() => controls.setPaused(!playing.paused, position)}
      >
        {playing.paused ? <PlayIcon /> : <PauseIcon />}
      </IconButton>
      <IconButton label="跳過" onClick={controls.skip}>
        <SkipForwardIcon />
      </IconButton>
      <PlayerBarVolumePanel {...volume} />
    </PlayerBar>
  )
}

/** True once on has held for ms. */
function useLate(on: boolean, ms: number) {
  const [late, setLate] = React.useState(false)
  React.useEffect(() => {
    if (!on) return
    const timer = setTimeout(() => setLate(true), ms)
    return () => {
      clearTimeout(timer)
      setLate(false)
    }
  }, [on, ms])
  return late
}

/** Under an empty queue, where no bar holds it. */
export function AutoplayAlone({ snapshot }: { snapshot: Snapshot }) {
  const { playing, setAutoplay } = useControls(snapshot)
  return <Autoplay on={playing.autoplay} onChange={setAutoplay} />
}

function Autoplay({
  on,
  onChange,
}: {
  on: boolean
  onChange: (on: boolean) => void
}) {
  return (
    <PlayerBarRow label="自動推薦">
      <Switch
        aria-label="自動推薦"
        checked={on}
        onCheckedChange={(next) => onChange(next)}
      />
    </PlayerBarRow>
  )
}

function IconButton({
  label,
  variant = "ghost",
  className,
  busy,
  onClick,
  children,
}: {
  label: string
  variant?: "ghost" | "default"
  className?: string
  busy?: boolean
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
            aria-busy={busy}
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
