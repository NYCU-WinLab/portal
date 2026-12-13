"use client"

import { CheckIcon, PlusIcon } from "lucide-react"
import * as React from "react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import type { searchMusic } from "@/lib/actions/music"

import { keep, search } from "../../actions"
import { ok } from "../../ok"
import { Cover, length } from "../../song"

type Track = Awaited<ReturnType<typeof searchMusic.run>>["tracks"][number]

/** The owner's search box on a playlist: the same search as the home page,
 * but each result goes into this playlist. The box stays filled after an
 * add, so several songs from one search go in one after another. has is the
 * playlist's video ids now, so a song already in it says so. */
export function SearchIntoPlaylist({
  playlistId,
  has,
}: {
  playlistId: string
  has: string[]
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

  const shown = query.trim() ? found : null
  const inList = new Set(has)
  return (
    <section aria-label="加歌" className="flex flex-col gap-4">
      <Input
        type="search"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder="搜尋歌名，或貼上 YouTube 連結"
        aria-label="搜尋要加進歌單的歌"
      />
      {searching && !shown && <p className="text-muted-foreground">搜尋中…</p>}
      {shown && (
        <ul className="flex flex-col">
          {shown.map((track) => (
            <li
              key={track.videoId}
              className="flex items-center gap-4 border-b border-border py-3"
            >
              <Cover src={track.thumbnail} className="size-12" />
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="truncate">{track.title}</span>
                <span className="truncate text-muted-foreground">
                  {[track.artist, length(track.durationS)]
                    .filter(Boolean)
                    .join("，")}
                </span>
              </div>
              <AddButton
                playlistId={playlistId}
                videoId={track.videoId}
                added={inList.has(track.videoId)}
              />
            </li>
          ))}
          {!shown.length && (
            <li className="py-3 text-muted-foreground">找不到這首歌</li>
          )}
        </ul>
      )}
    </section>
  )
}

function AddButton({
  playlistId,
  videoId,
  added,
}: {
  playlistId: string
  videoId: string
  added: boolean
}) {
  const [pending, setPending] = React.useState(false)
  if (added)
    return (
      <Button
        variant="ghost"
        size="icon"
        className="size-10"
        aria-label="已在歌單"
        disabled
      >
        <CheckIcon />
      </Button>
    )
  return (
    <Button
      variant="ghost"
      size="icon"
      className="size-10"
      aria-label="加進歌單"
      disabled={pending}
      onClick={async () => {
        setPending(true)
        const result = await keep({ playlistId, videoId })
        setPending(false)
        if (ok(result)) toast.success(`加進 ${result.data!.title}`)
      }}
    >
      <PlusIcon />
    </Button>
  )
}
