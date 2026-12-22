"use client"

import { HeartIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"

import { useLike } from "./controls"

/** The member's heart on a song: filled when they liked it, tap to flip. It
 * flips at once and falls back if the action fails. */
export function LikeButton({
  videoId,
  liked,
}: {
  videoId: string
  liked: boolean
}) {
  const [shown, flip] = useLike(videoId, liked)
  const label = shown ? "取消愛心" : "按愛心"
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="icon"
            aria-label={label}
            aria-pressed={shown}
            onClick={flip}
          />
        }
      >
        <HeartIcon className={shown ? "fill-current" : undefined} />
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}
