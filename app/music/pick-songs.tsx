"use client"

import { CheckIcon, PlusIcon, XIcon } from "lucide-react"
import * as React from "react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import type { searchMusic } from "@/lib/actions/music"

import { search } from "./actions"
import { ok } from "./ok"
import { Cover, length } from "./song"

type Track = Awaited<ReturnType<typeof searchMusic.run>>["tracks"][number]

// Songs to start a new playlist with: search as you type, add or take out
// results, and the picked songs stay listed in the order they were picked.
export function PickSongs({
  picked,
  onChange,
}: {
  picked: Track[]
  onChange: (picked: Track[]) => void
}) {
  const [query, setQuery] = React.useState("")
  const [found, setFound] = React.useState<Track[] | null>(null)
  const [searching, setSearching] = React.useState(false)
  const latest = React.useRef("")

  React.useEffect(() => {
    const text = query.trim()
    latest.current = text
    if (!text) return
    const timer = setTimeout(async () => {
      setSearching(true)
      const result = await search({ query: text })
      if (latest.current !== text) return
      setSearching(false)
      if (ok(result)) setFound(result.data!.tracks)
    }, 400)
    return () => clearTimeout(timer)
  }, [query])

  const chosen = new Set(picked.map((t) => t.videoId))
  const toggle = (track: Track) =>
    onChange(
      chosen.has(track.videoId)
        ? picked.filter((t) => t.videoId !== track.videoId)
        : [...picked, track]
    )
  const shown = query.trim() ? found : null

  return (
    <div className="flex flex-col gap-3">
      <Input
        type="search"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        // Enter must not submit the dialog; an Enter that picks a word in
        // an input method (Zhuyin) is left alone.
        onKeyDown={(event) => {
          const composing =
            event.nativeEvent.isComposing || event.keyCode === 229
          if (event.key === "Enter" && !composing) event.preventDefault()
        }}
        placeholder="搜尋歌名，或貼上 YouTube 連結"
        aria-label="搜尋要加進歌單的歌"
      />
      {/* Both lists keep a fixed height, so the dialog does not grow or
          move while songs are picked. */}
      <ul className="flex h-52 flex-col overflow-y-auto">
        {!shown && (
          <li className="py-2 text-muted-foreground">
            {searching ? "搜尋中…" : "搜尋歌曲，按 + 選進歌單"}
          </li>
        )}
        {shown?.map((track) => (
          <SongRow
            key={track.videoId}
            track={track}
            action={
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-10"
                aria-label={chosen.has(track.videoId) ? "取消選取" : "選取"}
                aria-pressed={chosen.has(track.videoId)}
                onClick={() => toggle(track)}
              >
                {chosen.has(track.videoId) ? <CheckIcon /> : <PlusIcon />}
              </Button>
            }
          />
        ))}
      </ul>
      <div className="flex flex-col gap-1">
        <p className="text-muted-foreground">已選 {picked.length} 首</p>
        <ol className="flex h-32 flex-col overflow-y-auto">
          {picked.map((track) => (
            <SongRow
              key={track.videoId}
              track={track}
              action={
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-10"
                  aria-label="移除"
                  onClick={() => toggle(track)}
                >
                  <XIcon />
                </Button>
              }
            />
          ))}
        </ol>
      </div>
    </div>
  )
}

function SongRow({ track, action }: { track: Track; action: React.ReactNode }) {
  return (
    <li className="flex items-center gap-3 border-b border-border py-2">
      <Cover src={track.thumbnail} className="size-10" />
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="truncate">{track.title}</span>
        <span className="truncate text-muted-foreground">
          {[track.artist, length(track.durationS)].filter(Boolean).join("，")}
        </span>
      </div>
      {action}
    </li>
  )
}
