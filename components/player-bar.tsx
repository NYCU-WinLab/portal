"use client"

import * as React from "react"
import {
  ChevronDownIcon,
  ChevronUpIcon,
  Volume1Icon,
  Volume2Icon,
  VolumeXIcon,
} from "lucide-react"

import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Progress } from "@/components/ui/progress"
import { Slider } from "@/components/ui/slider"
import {
  Toolbar,
  ToolbarPanel,
  ToolbarPanelContent,
  ToolbarPanelTrigger,
} from "@/components/ui/toolbar"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"

// A music player for app-shell's dock: what plays, the few controls used all
// the time, and a last button that opens the rest in a panel growing out of
// the bar. On a phone it is one floating row, with the progress along its
// bottom edge. From md up it is the footer of the window: the song on the
// left, the controls exactly in the middle, `end` on the right, and the
// progress on the line above it. The app passes the controls, so the bar
// knows no player.
function PlayerBar({
  cover,
  title,
  detail,
  progress,
  end,
  panel,
  className,
  children,
  ...props
}: Omit<React.ComponentProps<"div">, "title"> & {
  /** 48px square, rounded-control: the bar's corner minus its padding. */
  cover: React.ReactNode
  title: React.ReactNode
  /** One muted line: the artist, or what is wrong with the player. */
  detail?: React.ReactNode
  /** 0 to 100. */
  progress: number
  /** Right of the window from md up, before the last button: a like, the
   * volume. A phone has them in the panel. */
  end?: React.ReactNode
  /** Everything else: lyrics, then PlayerBarRow rows. */
  panel: React.ReactNode
  /** Icon buttons, the main one filled, in the middle from md up; keep to 2
   * on a phone. */
  children: React.ReactNode
}) {
  const [open, setOpen] = React.useState(false)
  const label = open ? "收起" : "展開"
  return (
    <Toolbar
      dock
      aria-label="播放器"
      className={cn("relative w-full max-md:pr-2 md:gap-4", className)}
      {...props}
    >
      <div className="flex min-w-0 flex-1 items-center gap-3">
        {cover}
        <div className="flex min-w-0 flex-col">
          <span className="truncate font-medium">{title}</span>
          <span className="truncate text-muted-foreground">
            {detail ?? " "}
          </span>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1 md:gap-2">
        {children}
      </div>
      <div className="flex shrink-0 items-center gap-1 md:min-w-0 md:flex-1 md:justify-end">
        {end && <div className="hidden items-center gap-1 md:flex">{end}</div>}
        <ToolbarPanel open={open} onOpenChange={setOpen}>
          <Tooltip>
            <TooltipTrigger
              render={
                <ToolbarPanelTrigger
                  render={
                    <Button variant="ghost" size="icon" aria-label={label} />
                  }
                />
              }
            >
              {open ? <ChevronDownIcon /> : <ChevronUpIcon />}
            </TooltipTrigger>
            <TooltipContent>{label}</TooltipContent>
          </Tooltip>
          <ToolbarPanelContent
            align="end"
            aria-label="播放器的其他控制"
            className="md:max-w-2xl"
          >
            {panel}
          </ToolbarPanelContent>
        </ToolbarPanel>
      </div>
      <div className="pointer-events-none absolute inset-x-5 bottom-0 md:inset-x-0 md:-top-px md:bottom-auto">
        <Progress
          aria-label="播放進度"
          value={progress}
          className="**:data-[slot=progress-track]:h-0.5"
        />
      </div>
    </Toolbar>
  )
}

/** One setting in the panel: its name and one control at the end. */
function PlayerBarRow({
  label,
  children,
}: {
  label: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <div
      data-slot="player-bar-row"
      className="flex min-h-10 items-center justify-between gap-4 pr-2 pl-3"
    >
      <span className="min-w-0 truncate">{label}</span>
      <span className="flex shrink-0 items-center">{children}</span>
    </div>
  )
}

/** The volume: a speaker that mutes, and a slider without a number. The app
 * remembers the level to come back to, and sends the changes at its own
 * pace (onChange runs on every step of a drag). */
function PlayerBarVolume({
  level,
  onChange,
  onMute,
  className,
}: {
  /** 0 to 100; 0 is muted. */
  level: number
  onChange: (level: number) => void
  /** Mutes, or brings back the level from before. */
  onMute: () => void
  className?: string
}) {
  const label = level ? "靜音" : "取消靜音"
  return (
    <div
      data-slot="player-bar-volume"
      className={cn("flex items-center gap-1", className)}
    >
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              variant="ghost"
              size="icon"
              aria-label={label}
              onClick={onMute}
            />
          }
        >
          <VolumeIcon level={level} />
        </TooltipTrigger>
        <TooltipContent>{label}</TooltipContent>
      </Tooltip>
      <Slider
        aria-label="音量"
        value={level}
        onValueChange={onChange}
        keyStep={5}
        wheel
        valueText={(now) => `${now}%`}
      />
    </div>
  )
}

function VolumeIcon({ level }: { level: number }) {
  if (!level) return <VolumeXIcon />
  return level < 50 ? <Volume1Icon /> : <Volume2Icon />
}

/** How long the phone's volume stays after the finger lets go. */
const VOLUME_STAYS_MS = 3000

/** The same volume for a phone's bar: the speaker opens it over the whole
 * bar, where a thumb has room to drag, and it closes by itself after. */
function PlayerBarVolumePanel(
  props: Omit<React.ComponentProps<typeof PlayerBarVolume>, "className">
) {
  const [open, setOpen] = React.useState(false)
  const [held, setHeld] = React.useState<boolean | null>(null)
  // Only a finger or a mouse starts the clock: someone on a keyboard or a
  // screen reader closes it themselves.
  React.useEffect(() => {
    if (!open || held === null) return
    if (!held) {
      const timer = setTimeout(() => setOpen(false), VOLUME_STAYS_MS)
      return () => clearTimeout(timer)
    }
    const release = () => setHeld(false)
    window.addEventListener("pointerup", release)
    window.addEventListener("pointercancel", release)
    return () => {
      window.removeEventListener("pointerup", release)
      window.removeEventListener("pointercancel", release)
    }
  }, [open, held])
  return (
    <ToolbarPanel
      open={open}
      onOpenChange={(next) => {
        setHeld(null)
        setOpen(next)
      }}
    >
      <ToolbarPanelTrigger
        render={
          <Button
            variant="ghost"
            size="icon"
            aria-label="音量"
            className="md:hidden"
          />
        }
      >
        <VolumeIcon level={props.level} />
      </ToolbarPanelTrigger>
      <ToolbarPanelContent
        aria-label="音量"
        onPointerDownCapture={() => setHeld(true)}
      >
        <PlayerBarVolume {...props} className="pr-4" />
      </ToolbarPanelContent>
    </ToolbarPanel>
  )
}

export { PlayerBar, PlayerBarRow, PlayerBarVolume, PlayerBarVolumePanel }
