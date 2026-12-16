"use client"

import {
  ChevronLeftIcon,
  ChevronRightIcon,
  HeartIcon,
  ListMusicIcon,
  ListPlusIcon,
  ListStartIcon,
  PlayIcon,
  PlusIcon,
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

import { add, like, queueList, unlike } from "./actions"
import { KeepItems, NewPlaylistDialog, useChoices } from "./keep"
import type { Section } from "./nav"
import { ok } from "./ok"
import type { Played } from "./played"
import { addedLine, Cover } from "./song"

type Home = Awaited<ReturnType<typeof musicHome.run>>
type Track = Home["favorites"][number]
type Playlist = Home["playlists"][number]

/** Cover art big enough for a card: YouTube Music art comes at 60px and
 * takes any size in its URL. */
function large(src: string | null) {
  return src?.replace(/=w\d+-h\d+(-[^/]*)?$/, "=w400-h400$1") ?? null
}

// The rows to browse, each scrolling sideways. The expand button opens
// a row in place.
export function Shelves({
  home,
  liked,
  playlists,
  shared,
  played,
  playedList,
  opened,
}: {
  home: Home
  /** Every song the member liked, newest like first. */
  liked: Track[]
  playlists: Playlist[]
  /** Other members' public playlists. */
  shared: Playlist[]
  played: Played[]
  /** The same songs as a list with times, drawn on the server: a browser may
   * format a time differently, which breaks hydration. */
  playedList: React.ReactNode
  /** The row that starts open. */
  opened?: Section
}) {
  const hearts = new Set(liked.map((track) => track.videoId))
  const card = (track: Track) => (
    <SongCard
      key={track.videoId}
      track={track}
      liked={hearts.has(track.videoId)}
    />
  )
  return (
    <>
      <Shelf
        id="liked"
        title="我的最愛"
        opened={opened === "liked"}
        all={[
          ...liked,
          ...home.favorites.filter((track) => !hearts.has(track.videoId)),
        ].map(card)}
      >
        {home.favorites.map(card)}
      </Shelf>
      <Shelf
        id="playlists"
        title="歌單"
        empty="還沒有歌單：在歌的選單按加進歌單"
        opened={opened === "playlists"}
        side={
          <NewPlaylistDialog
            trigger={
              <Button
                variant="ghost"
                size="icon"
                className="size-10"
                aria-label="新歌單"
              >
                <PlusIcon />
              </Button>
            }
          />
        }
      >
        {[
          ...playlists.map((playlist) => (
            <PlaylistCard key={playlist.id} playlist={playlist} />
          )),
          ...shared.map((playlist) => (
            <PlaylistCard key={playlist.id} playlist={playlist} byOwner />
          )),
        ]}
      </Shelf>
      <Shelf
        id="played"
        title="播過"
        opened={opened === "played"}
        all={playedList}
      >
        {played
          .filter((item) => item.status !== "removed")
          .map((item) => (
            <SongCard
              key={item.id}
              track={item.track}
              liked={item.liked}
              detail={addedLine(item)}
            />
          ))}
      </Shelf>
      <Shelf title="為你推薦">{home.recommended.map(card)}</Shelf>
      <Shelf title="大家最近在聽">{home.recent.map(card)}</Shelf>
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
          <SongCard
            key={track.videoId}
            track={track}
            liked={hearts.has(track.videoId)}
            by={by}
            detail={`${by.name} 的最愛`}
          />
        ))}
      </Shelf>
    </>
  )
}

/** Cards a row shows without being opened or scrolled, about. */
const FEW = 4

function Shelf({
  id,
  title,
  side,
  empty = "還沒有歌",
  all,
  opened = false,
  children,
}: {
  /** A row with an id has an expand button, which opens it in place. */
  id?: Section
  title: string
  side?: React.ReactNode
  empty?: string
  /** What the opened row holds, when it is more than its cards. */
  all?: React.ReactNode
  opened?: boolean
  children: React.ReactNode[]
}) {
  const row = React.useRef<HTMLDivElement>(null)
  const [open, setOpen] = React.useState(opened)
  const scroll = (way: 1 | -1) =>
    row.current?.scrollBy({
      left: way * row.current.clientWidth * 0.8,
      behavior: "smooth",
    })
  return (
    <section
      id={id}
      aria-label={title}
      className="flex scroll-mt-24 flex-col gap-4"
    >
      <SectionHeader
        title={title}
        actions={
          <>
            {side}
            {!open && children.length > FEW && (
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
            {id && children.length > 0 && (
              <Button
                variant="ghost"
                aria-expanded={open}
                onClick={() => setOpen(!open)}
              >
                {open ? "收起" : "全部"}
              </Button>
            )}
          </>
        }
      />
      {!children.length ? (
        <p className="text-muted-foreground">{empty}</p>
      ) : !open ? (
        <div
          ref={row}
          className="-mx-4 flex snap-x snap-mandatory scroll-px-4 gap-4 overflow-x-auto px-4 pb-2"
        >
          {children}
        </div>
      ) : all && !Array.isArray(all) ? (
        all
      ) : (
        <div className="flex flex-wrap gap-4">{all ?? children}</div>
      )}
    </section>
  )
}

const ways = [
  { as: "queue", label: "加入佇列", Icon: ListPlusIcon, done: "已加入佇列" },
  { as: "next", label: "下一首播", Icon: ListStartIcon, done: "排在下一首" },
  { as: "cut_in", label: "插播", Icon: ZapIcon, done: "插播中" },
] as const

/** What to do with a song, behind any trigger: queue it, heart it, keep it
 * in a playlist, and whatever the page adds after a line. */
export function SongMenu({
  videoId,
  liked,
  trigger,
  align = "start",
  extra,
  onAdded = () => {},
  children,
}: {
  videoId: string
  /** Whether the member hearted it; the heart item shows only when known. */
  liked?: boolean
  trigger: React.ReactElement
  align?: "start" | "end"
  /** Menu items of the page, such as moving the song in a playlist. */
  extra?: React.ReactNode
  /** Runs after the song went into the queue. */
  onAdded?: () => void
  children: React.ReactNode
}) {
  const { choices, load } = useChoices()
  const [naming, setNaming] = React.useState(false)
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger render={trigger}>{children}</DropdownMenuTrigger>
        <DropdownMenuContent align={align}>
          {ways.map(({ as, label, Icon, done }) => (
            <DropdownMenuItem
              key={as}
              onClick={async () => {
                const result = await add({ videoId, as })
                if (!ok(result)) return
                toast.success(result.data!.already ? "已經在佇列裡" : done)
                onAdded()
              }}
            >
              <Icon />
              {label}
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          {liked !== undefined && (
            <DropdownMenuItem
              onClick={async () =>
                ok(await (liked ? unlike : like)({ videoId }))
              }
            >
              <HeartIcon className={liked ? "fill-current" : undefined} />
              {liked ? "取消愛心" : "按愛心"}
            </DropdownMenuItem>
          )}
          <DropdownMenuSub onOpenChange={(open) => open && void load()}>
            <DropdownMenuSubTrigger>
              <ListMusicIcon />
              加進歌單
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              <KeepItems
                videoId={videoId}
                choices={choices}
                onNew={() => setNaming(true)}
              />
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          {extra && (
            <>
              <DropdownMenuSeparator />
              {extra}
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <NewPlaylistDialog
        open={naming}
        onOpenChange={setNaming}
        videoId={videoId}
      />
    </>
  )
}

/** A song as a cover with its name; a tap opens what to do with it. */
function SongCard({
  track,
  liked,
  by,
  detail = track.artist,
}: {
  track: Track
  liked: boolean
  by?: { id: string; name: string }
  /** The line under the title. */
  detail?: string
}) {
  return (
    <SongMenu
      videoId={track.videoId}
      liked={liked}
      trigger={
        <button
          type="button"
          aria-label={track.title}
          className="group flex w-36 shrink-0 snap-start flex-col gap-2 text-left sm:w-40"
        />
      }
    >
      <div className="relative">
        <Cover src={large(track.thumbnail)} className="aspect-square w-full" />
        {by && (
          <div className="absolute top-2 left-2">
            <MemberAvatar id={by.id} name={by.name} />
          </div>
        )}
      </div>
      <div className="flex min-w-0 flex-col">
        <span className="truncate font-medium">{track.title}</span>
        <span className="truncate text-muted-foreground">{detail}</span>
      </div>
    </SongMenu>
  )
}

/** Four covers of a playlist; the card opens it, the button queues it. */
function PlaylistCard({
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
