"use client"

import * as React from "react"
import { ChevronDownIcon, ChevronUpIcon } from "lucide-react"

import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Progress } from "@/components/ui/progress"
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

// A music player as one floating row, for app-shell's dock: what plays, the
// few controls used all the time, and a last button that opens the rest in a
// panel growing out of the bar. How far the song is runs along the bar's
// bottom edge. The app passes the controls, so the bar knows no player.
function PlayerBar({
  cover,
  title,
  detail,
  progress,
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
  /** Everything else: lyrics, then PlayerBarRow rows. */
  panel: React.ReactNode
  /** Icon buttons, the main one filled; keep to 2 on a phone. */
  children: React.ReactNode
}) {
  const [open, setOpen] = React.useState(false)
  const label = open ? "收起" : "展開"
  return (
    <Toolbar
      aria-label="播放器"
      className={cn("relative w-full pr-2", className)}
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
      {children}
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
        <ToolbarPanelContent aria-label="播放器的其他控制">
          {panel}
        </ToolbarPanelContent>
      </ToolbarPanel>
      <div className="pointer-events-none absolute inset-x-5 bottom-0">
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

export { PlayerBar, PlayerBarRow }
