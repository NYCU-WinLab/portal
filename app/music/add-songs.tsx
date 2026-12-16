"use client"

import { EllipsisIcon, ListPlusIcon, UploadIcon } from "lucide-react"
import * as React from "react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import type { searchMusic } from "@/lib/actions/music"
import type { Track } from "@/lib/youtube"

import { add, addList, newPlaylist, search } from "./actions"
import { ok } from "./ok"
import { SongMenu } from "./shelves"
import { Cover, length } from "./song"

type Found = Awaited<ReturnType<typeof searchMusic.run>>

// One box for everything: type a song to search YouTube Music, or paste a
// link (a YouTube song or playlist, a Bilibili video, a live Twitch channel).
// Results come as you type. Beside it, upload an audio or video file; it
// shows as the one result, to queue like any song.
export function AddSongs() {
  const [query, setQuery] = React.useState("")
  const [found, setFound] = React.useState<Found | null>(null)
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
      if (ok(result)) setFound(result.data!)
    }, 400)
    return () => clearTimeout(timer)
  }, [query])

  const [uploaded, setUploaded] = React.useState<Track | null>(null)
  const [uploading, setUploading] = React.useState(false)
  const shown = uploaded
    ? { tracks: [uploaded], playlist: null }
    : query.trim()
      ? found
      : null
  const clear = () => {
    setQuery("")
    setFound(null)
    setUploaded(null)
  }

  return (
    <section aria-label="點歌" className="flex flex-col gap-4">
      <div className="flex gap-2">
        <Input
          type="search"
          value={query}
          onChange={(event) => {
            setUploaded(null)
            setQuery(event.target.value)
          }}
          placeholder="搜尋歌名，或貼上 YouTube、Bilibili、Twitch 連結"
          aria-label="搜尋歌曲"
        />
        <Upload
          pending={uploading}
          onPending={setUploading}
          onUploaded={setUploaded}
        />
      </div>
      {uploading && <p className="text-muted-foreground">上傳中…</p>}
      {searching && !shown && <p className="text-muted-foreground">搜尋中…</p>}
      {shown && (
        <ul className="flex flex-col">
          {shown.playlist && (
            <PlaylistRow playlist={shown.playlist} onAdded={clear} />
          )}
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
              <AddButtons videoId={track.videoId} onAdded={clear} />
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

/** Picks an audio or video file and uploads it; the page shows the result. */
function Upload({
  pending,
  onPending: setPending,
  onUploaded,
}: {
  pending: boolean
  onPending: (pending: boolean) => void
  onUploaded: (track: Track) => void
}) {
  const input = React.useRef<HTMLInputElement>(null)
  const send = async (file: File) => {
    setPending(true)
    try {
      const response = await fetch(
        `/api/music/upload?name=${encodeURIComponent(file.name)}`,
        { method: "PUT", body: file }
      )
      const body = (await response.json().catch(() => ({}))) as {
        track?: Track
        error?: string
      }
      if (!response.ok || !body.track) toast.error(body.error ?? "上傳失敗")
      else onUploaded(body.track)
    } catch {
      toast.error("上傳失敗")
    } finally {
      setPending(false)
    }
  }
  return (
    <>
      <input
        ref={input}
        type="file"
        accept="audio/*,video/*"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ""
          if (file) void send(file)
        }}
      />
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              variant="outline"
              size="icon"
              className="size-10"
              aria-label="上傳音檔"
              disabled={pending}
              onClick={() => input.current?.click()}
            />
          }
        >
          <UploadIcon />
        </TooltipTrigger>
        <TooltipContent>上傳</TooltipContent>
      </Tooltip>
    </>
  )
}

/** Queue one song with a tap; the menu beside it plays it next, cuts it in or
 * keeps it in a playlist. onAdded runs after it went into the queue. */
export function AddButtons({
  videoId,
  onAdded = () => {},
}: {
  videoId: string
  onAdded?: () => void
}) {
  const [pending, setPending] = React.useState(false)
  return (
    <div className="flex shrink-0 gap-1">
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              variant="outline"
              size="icon"
              aria-label="加入佇列"
              disabled={pending}
              onClick={async () => {
                setPending(true)
                const result = await add({ videoId, as: "queue" })
                setPending(false)
                if (!ok(result)) return
                toast.success(
                  result.data!.already ? "已經在佇列裡" : "已加入佇列"
                )
                onAdded()
              }}
            />
          }
        >
          <ListPlusIcon />
        </TooltipTrigger>
        <TooltipContent>加入佇列</TooltipContent>
      </Tooltip>
      <SongMenu
        videoId={videoId}
        align="end"
        onAdded={onAdded}
        trigger={<Button variant="ghost" size="icon" aria-label="更多" />}
      >
        <EllipsisIcon />
      </SongMenu>
    </div>
  )
}

function PlaylistRow({
  playlist,
  onAdded,
}: {
  playlist: NonNullable<Found["playlist"]>
  onAdded: () => void
}) {
  const [pending, setPending] = React.useState(false)
  return (
    <li className="flex items-center gap-4 border-b border-border py-3">
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="truncate font-medium">{playlist.title}</span>
        <span className="text-muted-foreground">歌單，{playlist.count} 首</span>
      </div>
      <Button
        variant="outline"
        disabled={pending}
        onClick={async () => {
          setPending(true)
          const result = await newPlaylist({ youtube: playlist.id })
          setPending(false)
          if (!ok(result)) return
          toast.success(`存成歌單 ${result.data!.title}`)
          onAdded()
        }}
      >
        存成歌單
      </Button>
      <Button
        disabled={pending}
        onClick={async () => {
          setPending(true)
          const result = await addList({ playlist: playlist.id })
          setPending(false)
          if (!ok(result)) return
          toast.success(`加入 ${result.data!.added} 首`)
          onAdded()
        }}
      >
        {pending ? "加入中…" : "全部加入"}
      </Button>
    </li>
  )
}
