"use client"

import { CheckIcon, PlusIcon } from "lucide-react"
import * as React from "react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"

import { addToPlaylist } from "../actions"
import { useMusicSearch } from "../add-songs"
import { ok } from "../ok"
import { Cover, length } from "../song"

/** The owner's search box on a playlist: the same search as the queue's,
 * but each result goes into this playlist. The box stays filled after an
 * add, so several songs from one search go in one after another. has is
 * the playlist's video ids now, so a song already in it says so. */
export function SearchIntoPlaylist({
  playlistId,
  has,
}: {
  playlistId: string
  has: string[]
}) {
  const { query, setQuery, shown, searching } = useMusicSearch()
  const inList = new Set(has)
  return (
    <section aria-label="加歌" className="flex flex-col gap-4">
      <Input
        type="search"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder="搜尋歌名或貼上連結，把歌加進這份歌單"
        aria-label="搜尋要加進歌單的歌"
      />
      {searching && !shown && <p className="text-muted-foreground">搜尋中…</p>}
      {shown && (
        <ul className="flex flex-col">
          {shown.tracks.map((track) => (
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
          {!shown.tracks.length && (
            <li className="py-3 text-muted-foreground">
              找不到符合「{query.trim()}」的歌
            </li>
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
  // The page refreshes after the add and passes added; until then the
  // button already shows it.
  const [done, setDone] = React.useState(false)
  // Taken out of the playlist meanwhile: offer it again.
  const [was, setWas] = React.useState(added)
  if (was !== added) {
    setWas(added)
    if (!added) setDone(false)
  }
  if (added || done)
    return (
      <Button variant="ghost" disabled>
        <CheckIcon />
        已在歌單
      </Button>
    )
  return (
    <Button
      variant="outline"
      disabled={pending}
      onClick={async () => {
        setPending(true)
        const result = await addToPlaylist({ playlistId, videoId })
        setPending(false)
        if (ok(result)) setDone(true)
      }}
    >
      <PlusIcon />
      {pending ? "加入中…" : "加入歌單"}
    </Button>
  )
}
