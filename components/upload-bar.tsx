"use client"

import * as React from "react"
import { RotateCwIcon, XIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Progress } from "@/components/ui/progress"

// What is on its way up, as one line at the foot of a pane: the file being
// sent, how many, how far in all. It stays while members move between
// folders. One that failed takes the line, with the way to go on.
function UploadBar({
  name,
  at,
  count,
  progress,
  error,
  onRetry,
  onCancel,
}: {
  /** The file being sent, or the one that failed. */
  name: string
  /** Which one it is, from 1, of how many. */
  at: number
  count: number
  /** Of all of them together, from 0 to 1. */
  progress: number
  /** Why it stopped, in a few words. */
  error?: string
  onRetry?: () => void
  onCancel: () => void
}) {
  const percent = Math.floor(progress * 100)
  return (
    <div
      data-slot="upload-bar"
      className="flex flex-col gap-2 border-t border-border pt-2"
    >
      <div className="flex min-h-10 items-center gap-2">
        <span className="min-w-0 flex-1 truncate">{name}</span>
        {error ? (
          <span role="alert" className="shrink-0 text-destructive">
            {error}
          </span>
        ) : (
          <span className="shrink-0 text-muted-foreground tabular-nums">
            {count > 1 && `第 ${at} 個，共 ${count} 個，`}
            {percent}%
          </span>
        )}
        {error && onRetry && (
          <Button
            variant="ghost"
            size="icon"
            aria-label="重試"
            onClick={onRetry}
          >
            <RotateCwIcon />
          </Button>
        )}
        <Button
          variant="ghost"
          size="icon"
          aria-label="取消上傳"
          onClick={onCancel}
        >
          <XIcon />
        </Button>
      </div>
      <Progress value={percent} aria-label="上傳進度" />
    </div>
  )
}

export { UploadBar }
