"use client"

import { RotateCcwIcon } from "lucide-react"

import { ConfirmDialog } from "@/components/confirm-dialog"
import { EmptyState } from "@/components/empty-state"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import type { VoiceJobStatus } from "@/lib/actions/door-voice"
import { report } from "@/lib/report"

import { PlayButton } from "../sounds/play-button"
import { rerecord } from "./actions"
import { VoiceProgress } from "./voice-progress"

type Clip = { id: string; voice: string; text: string }

// Every clip the door speaks, by voice and A to Z, then the ones still
// waiting for the voice job, in the order it makes them. Re-recording
// deletes a clip; the job makes it again as soon as it gets to it.
export function ClipList({
  clips,
  missing,
  job,
  names,
}: {
  clips: Clip[]
  missing: { voice: string; text: string }[]
  job: VoiceJobStatus
  names: Record<string, string>
}) {
  const voiceName = (voice: string) => (
    <span className="shrink-0 text-muted-foreground">
      {names[voice] ?? voice}
    </span>
  )
  if (clips.length === 0 && missing.length === 0)
    return <EmptyState noun="語音" />
  return (
    <ul className="flex stagger-rise flex-col">
      {clips.map((clip) => (
        <li
          key={clip.id}
          className="flex min-h-14 items-center gap-4 border-b border-border py-2"
        >
          <PlayButton src={`/door/voice/files/${clip.id}`} label={clip.text} />
          <span className="min-w-0 flex-1 truncate">{clip.text}</span>
          {voiceName(clip.voice)}
          <ConfirmDialog
            trigger={
              <Button variant="ghost" size="icon" aria-label="重錄">
                <RotateCcwIcon />
              </Button>
            }
            title={`重錄「${clip.text}」？`}
            confirmLabel="重錄"
            onConfirm={() => report(rerecord(clip.id), "已排入重錄")}
          />
        </li>
      ))}
      {missing.map(({ voice, text }) => (
        <li
          key={`${voice}\n${text}`}
          className="flex min-h-14 items-center gap-4 border-b border-border py-2"
        >
          <span className="size-9 shrink-0" />
          <span className="min-w-0 flex-1 truncate text-muted-foreground">
            {text}
          </span>
          {voiceName(voice)}
          {text === job.text && voice === job.voice ? (
            <VoiceProgress step={job.step} steps={job.steps} />
          ) : (
            <Badge variant="muted">{job.online ? "排隊中" : "等錄音"}</Badge>
          )}
        </li>
      ))}
    </ul>
  )
}
