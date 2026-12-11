"use client"

import {
  ChevronLeftIcon,
  ChevronRightIcon,
  ListMusicIcon,
  ListPlusIcon,
  ListStartIcon,
  PlayIcon,
  ZapIcon,
} from "lucide-react"
import Link from "next/link"
import * as React from "react"
import { toast } from "sonner"

import { AvatarStack } from "@/components/avatar-stack"
import { MemberAvatar } from "@/components/member-avatar"
import { SectionHeader } from "@/components/page-header"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import type { musicHome } from "@/lib/actions/music-home"

import { add, queueList } from "./actions"
import { KeepItems, NewPlaylistDialog, useChoices } from "./keep"
import { ok } from "./ok"
import { Cover } from "./song"

type Home = Awaited<ReturnType<typeof musicHome.run>>
type Track = Home["favorites"][number]
type Playlist = Home["playlists"][number]

/** Cover art big enough for a card: YouTube Music art comes at 60px and
 * takes any size in its URL. */
function large(src: string | null) {
  return src?.replace(/=w\d+-h\d+(-[^/]*)?$/, "=w400-h400$1") ?? null
}

// The browse rows of the music home page, each scrolling sideways.
export function Shelves({ home }: { home: Home }) {
  return (
    <div className="flex flex-col gap-12">
      <Shelf title="我的最愛" href="/music/liked">
        {home.favorites.map((track) => (
          <SongCard key={track.videoId} track={track} />
        ))}
      </Shelf>
      <Shelf
        title="我的歌單"
        href="/music/playlists"
        empty="還沒有歌單：在歌的選單按加進歌單"
      >
        {home.playlists.map((playlist) => (
          <PlaylistCard key={playlist.id} playlist={playlist} />
        ))}
      </Shelf>
      <Shelf title="為你推薦">
        {home.recommended.map((track) => (
          <SongCard key={track.videoId} track={track} />
        ))}
      </Shelf>
      <Shelf title="大家最近在聽">
        {home.recent.map((track) => (
          <SongCard key={track.videoId} track={track} />
        ))}
      </Shelf>
      <Shelf
        title="現在的實驗室歌單"
        side={
          home.lab.people.length ? (
            <AvatarStack people={home.lab.people} />
          ) : undefined
        }
        empty="現在沒有人刷卡進實驗室"
      >
        {home.lab.songs.map(({ track, by }) => (
          <SongCard key={track.videoId} track={track} by={by} />
        ))}
      </Shelf>
    </div>
  )
}

function Shelf({
  title,
  href,
  side,
  empty = "還沒有歌",
  children,
}: {
  title: string
  href?: string
  side?: React.ReactNode
  empty?: string
  children: React.ReactNode[]
}) {
  const row = React.useRef<HTMLDivElement>(null)
  const scroll = (way: 1 | -1) =>
    row.current?.scrollBy({
      left: way * row.current.clientWidth * 0.8,
      behavior: "smooth",
    })
  return (
    <section aria-label={title} className="flex flex-col gap-4">
      <SectionHeader
        title={title}
        actions={
          <>
            {side}
            {children.length > 4 && (
              <div className="hidden gap-1 sm:flex">
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="往左"
                  onClick={() => scroll(-1)}
                >
                  <ChevronLeftIcon />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="往右"
                  onClick={() => scroll(1)}
                >
                  <ChevronRightIcon />
                </Button>
              </div>
            )}
            {href && (
              <Button variant="ghost" render={<Link href={href} prefetch />}>
                全部
              </Button>
            )}
          </>
        }
      />
      {children.length ? (
        <div
          ref={row}
          className="-mx-4 flex snap-x snap-mandatory scroll-px-4 gap-4 overflow-x-auto px-4 pb-2"
        >
          {children}
        </div>
      ) : (
        <p className="text-muted-foreground">{empty}</p>
      )}
    </section>
  )
}

const ways = [
  { as: "queue", label: "加入佇列", Icon: ListPlusIcon, done: "已加入佇列" },
  { as: "next", label: "下一首播", Icon: ListStartIcon, done: "排在下一首" },
  { as: "cut_in", label: "插播", Icon: ZapIcon, done: "插播中" },
] as const

/** A song as a cover with its name; a tap opens what to do with it. */
function SongCard({
  track,
  by,
}: {
  track: Track
  by?: { id: string; name: string }
}) {
  const { choices, load } = useChoices()
  const [naming, setNaming] = React.useState(false)
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <button
              type="button"
              aria-label={track.title}
              className="group flex w-36 shrink-0 snap-start flex-col gap-2 text-left sm:w-40"
            />
          }
        >
          <div className="relative">
            <Cover
              src={large(track.thumbnail)}
              className="aspect-square w-full"
            />
            {by && (
              <div className="absolute top-2 left-2">
                <MemberAvatar id={by.id} name={by.name} />
              </div>
            )}
          </div>
          <div className="flex min-w-0 flex-col">
            <span className="truncate font-medium">{track.title}</span>
            <span className="truncate text-muted-foreground">
              {by ? `${by.name} 的最愛` : track.artist}
            </span>
          </div>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          {ways.map(({ as, label, Icon, done }) => (
            <DropdownMenuItem
              key={as}
              onClick={async () => {
                const result = await add({ videoId: track.videoId, as })
                if (!ok(result)) return
                toast.success(result.data!.already ? "已經在佇列裡" : done)
              }}
            >
              <Icon />
              {label}
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuSub onOpenChange={(open) => open && void load()}>
            <DropdownMenuSubTrigger>
              <ListMusicIcon />
              加進歌單
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              <KeepItems
                videoId={track.videoId}
                choices={choices}
                onNew={() => setNaming(true)}
              />
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        </DropdownMenuContent>
      </DropdownMenu>
      <NewPlaylistDialog
        open={naming}
        onOpenChange={setNaming}
        videoId={track.videoId}
      />
    </>
  )
}

/** Four covers of a playlist; the card opens it, the button queues it. */
export function PlaylistCard({
  playlist,
  byOwner = false,
}: {
  playlist: Playlist
  /** Someone else's: say whose it is, not whether it is public. */
  byOwner?: boolean
}) {
  const [pending, setPending] = React.useState(false)
  const covers = playlist.covers.slice(0, 4)
  const href = `/music/playlists/${playlist.id}`
  return (
    <div className="flex w-36 shrink-0 snap-start flex-col gap-2 sm:w-40">
      <div className="relative">
        <Link
          href={href}
          prefetch
          aria-label={playlist.title}
          className="block"
        >
          {covers.length >= 4 ? (
            <div className="grid aspect-square w-full grid-cols-2 overflow-hidden rounded-control bg-muted">
              {covers.map((src, i) => (
                <Cover key={i} src={large(src)} className="size-full" bare />
              ))}
            </div>
          ) : (
            <Cover
              src={large(covers[0] ?? null)}
              className="aspect-square w-full"
            />
          )}
        </Link>
        <Button
          size="icon"
          aria-label={`${playlist.title} 整張加入佇列`}
          disabled={pending || !playlist.count}
          className="absolute right-2 bottom-2 size-10 rounded-full"
          onClick={async () => {
            setPending(true)
            const result = await queueList({ playlistId: playlist.id })
            setPending(false)
            if (ok(result)) toast.success(`加入 ${result.data!.added} 首`)
          }}
        >
          <PlayIcon />
        </Button>
      </div>
      <Link href={href} prefetch className="flex min-w-0 flex-col">
        <span className="truncate font-medium">{playlist.title}</span>
        <span className="truncate text-muted-foreground">
          {[
            byOwner
              ? playlist.owner
              : playlist.visibility === "public" && "公開",
            `${playlist.count} 首`,
          ]
            .filter(Boolean)
            .join("，")}
        </span>
      </Link>
    </div>
  )
}
