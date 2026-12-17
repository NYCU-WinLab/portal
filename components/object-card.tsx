"use client"

import dynamic from "next/dynamic"
import Link from "next/link"
import {
  ArrowUpRightIcon,
  CalendarIcon,
  FileIcon,
  LockIcon,
  MusicIcon,
} from "lucide-react"
import { useRouter } from "next/navigation"
import * as React from "react"
import { toast } from "sonner"

import { react } from "@/app/gallery/actions"
import { Cover, duration } from "@/app/music/song"
import { usePosition } from "@/app/music/use-position"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Progress } from "@/components/ui/progress"
import { Toggle } from "@/components/ui/toggle"
import { MemeMedia } from "@/components/meme-media"
import { type CardView, meetingWhen } from "@/lib/chat/cards"
import { type CardKind, nameOf, type ShownCard } from "@/lib/chat/refs"
import { reactionEmoji } from "@/lib/gallery/reactions"
import { cn } from "@/lib/utils"

const FirstPage = dynamic(
  () => import("@/components/pdf-first-page").then((m) => m.PdfFirstPage),
  { ssr: false }
)

const frame =
  "mt-1 flex w-full max-w-md flex-col overflow-hidden rounded-control border border-border"

type Look<L> = Extract<CardView, { look: L }> & { href: string }

// A portal object in a chat message (issue 662), as the reader may see it.
// One they may not see says only what it is; one that could not be read just
// now is a link to its page.
export function ObjectCard({
  kind,
  card,
}: {
  kind: CardKind
  card: ShownCard | undefined
}) {
  const { name, one } = nameOf(kind)
  if (!card || card.state === "hidden")
    return (
      <div
        data-slot="object-card"
        className={cn(
          frame,
          "min-h-12 flex-row items-center gap-3 border-dashed px-4 py-3 text-muted-foreground"
        )}
      >
        <LockIcon aria-hidden className="size-4 shrink-0" />
        你看不到{one}
      </div>
    )
  if (card.state === "failed")
    return (
      <Link
        data-slot="object-card"
        href={card.href}
        className={cn(
          frame,
          "min-h-12 flex-row items-center gap-3 px-4 py-3 hover:bg-muted"
        )}
      >
        <span className="text-primary">開啟{name}</span>
        <ArrowUpRightIcon
          aria-hidden
          className="ml-auto size-4 shrink-0 text-muted-foreground"
        />
      </Link>
    )
  if (card.look === "photo") return <PhotoCard {...card} />
  if (card.look === "bento") return <BentoCard {...card} />
  if (card.look === "meeting") return <MeetingCard {...card} />
  if (card.look === "file") return <FileCard {...card} />
  if (card.look === "music") return <MusicCard {...card} />
  if (card.look === "meme")
    // A meme is the message itself, like a sticker: no frame, no title.
    return (
      <div
        data-slot="object-card"
        className="mt-1 w-fit max-w-60 overflow-hidden rounded-control"
      >
        <MemeMedia
          id={card.id}
          media={card.media}
          width={card.width}
          height={card.height}
          title={card.title}
          className="max-h-60 w-auto"
        />
      </div>
    )
  return (
    <Link
      data-slot="object-card"
      href={card.href}
      className={cn(
        frame,
        "min-h-14 flex-row items-center gap-4 px-4 py-3 hover:bg-muted"
      )}
    >
      {card.thumb && <Cover src={card.thumb} className="size-14" />}
      <Words {...card} />
    </Link>
  )
}

function Words({
  title,
  detail,
  short = false,
}: {
  title: string
  detail?: string
  /** One line of detail, in a row that stays one row on a phone. */
  short?: boolean
}) {
  return (
    <span className="flex min-w-0 flex-1 flex-col">
      <span className="truncate font-medium">{title}</span>
      {detail && (
        <span
          className={cn(
            "text-muted-foreground",
            short ? "truncate" : "line-clamp-2"
          )}
        >
          {detail}
        </span>
      )}
    </span>
  )
}

// Up to 4 of the set in a square, the last one counting the rest.
function PhotoCard({ id, href, title, detail, ...card }: Look<"photo">) {
  const router = useRouter()
  const [liked, setLiked] = React.useOptimistic(card.liked)
  const [, startTransition] = React.useTransition()
  const likes = card.likes - Number(card.liked) + Number(liked)
  const tiles = card.tiles.slice(0, 4)
  const more = card.tiles.length - tiles.length
  return (
    <div data-slot="object-card" className={frame}>
      <Link
        href={href}
        aria-label={title}
        className={cn(
          "grid gap-0.5",
          tiles.length === 1
            ? "aspect-4/3"
            : tiles.length === 2
              ? "aspect-2/1 grid-cols-2"
              : "aspect-square grid-cols-2 grid-rows-2"
        )}
      >
        {tiles.map((tile, i) => (
          <span
            key={tile}
            className={cn(
              "relative min-h-0 bg-muted",
              tiles.length === 3 && i === 0 && "row-span-2"
            )}
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- served by /gallery/media behind the session */}
            <img
              src={`/gallery/media/${tile}/thumb`}
              alt=""
              loading="lazy"
              className="absolute inset-0 size-full object-cover"
            />
            {more > 0 && i === tiles.length - 1 && (
              <span className="absolute inset-0 flex items-center justify-center bg-background/60 text-title font-medium tabular-nums">
                +{more}
              </span>
            )}
          </span>
        ))}
      </Link>
      <div className="flex items-center gap-4 px-4 py-3">
        <Link href={href} className="flex min-w-0 flex-1">
          <Words title={title} detail={detail} />
        </Link>
        <Toggle
          size="text"
          aria-label="讚"
          className="rounded-full tabular-nums"
          pressed={liked}
          onPressedChange={(on) =>
            startTransition(async () => {
              setLiked(on)
              const { error } = await react({
                photoId: id,
                reaction: on ? "like" : null,
              }).catch(() => ({ error: "沒有送出" }))
              if (error) toast.error(error)
              else router.refresh()
            })
          }
        >
          <span aria-hidden>{reactionEmoji.like}</span>
          {likes > 0 && likes}
        </Toggle>
      </div>
    </div>
  )
}

function BentoCard({ href, title, detail, thumb, open }: Look<"bento">) {
  return (
    <div data-slot="object-card" className={frame}>
      {thumb && (
        <Link
          href={href}
          aria-label={title}
          className="relative aspect-6/1 overflow-hidden bg-muted"
        >
          {/* eslint-disable-next-line @next/next/no-img-element -- served by /bento behind the session */}
          <img
            src={thumb}
            alt=""
            loading="lazy"
            className="absolute inset-0 size-full object-cover"
          />
        </Link>
      )}
      <div className="flex flex-col gap-2 px-4 py-3">
        <Link href={href} className="flex flex-col gap-1">
          <span className="flex items-center justify-between gap-3">
            <span className="min-w-0 truncate font-medium">{title}</span>
            <Badge variant={open ? "default" : "muted"}>
              {open ? "開單中" : "已關單"}
            </Badge>
          </span>
          <span className="line-clamp-2 text-muted-foreground">{detail}</span>
        </Link>
        {open && (
          <Button
            className="self-start"
            nativeButton={false}
            render={<Link href={`${href}?order=1`} />}
          >
            點餐
          </Button>
        )}
      </div>
    </div>
  )
}

function MeetingCard({ href, title, detail, ...meeting }: Look<"meeting">) {
  // Starts from the server's clock, so both draw the same words.
  const [now, setNow] = React.useState(() => Date.parse(meeting.now))
  React.useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(id)
  }, [])
  const when = meetingWhen(meeting, Math.max(now, Date.parse(meeting.now)))
  return (
    <Link
      data-slot="object-card"
      href={href}
      className={cn(
        frame,
        "flex-row items-center gap-4 px-4 py-3 hover:bg-muted"
      )}
    >
      <Tile>
        <CalendarIcon />
      </Tile>
      <Words title={title} detail={detail} short />
      <Badge variant={when.tone} className="tabular-nums">
        {when.text}
      </Badge>
    </Link>
  )
}

function FileCard({ href, title, detail, preview }: Look<"file">) {
  const [pages, setPages] = React.useState<number>()
  const src = `${href}/raw`
  return (
    <div data-slot="object-card" className={frame}>
      {preview && (
        <Link
          href={href}
          aria-label={title}
          className="relative flex aspect-3/2 justify-center overflow-hidden bg-muted"
        >
          {preview === "pdf" ? (
            <FirstPage file={src} onPages={setPages} />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element -- served by /cloud behind the session
            <img
              src={src}
              alt=""
              loading="lazy"
              className="absolute inset-0 size-full object-cover"
            />
          )}
        </Link>
      )}
      <div className="flex items-center gap-4 px-4 py-3">
        {!preview && (
          <Tile>
            <FileIcon />
          </Tile>
        )}
        <Words
          title={title}
          detail={[pages && `${pages} 頁`, detail].filter(Boolean).join("，")}
        />
        <Button
          variant="outline"
          nativeButton={false}
          render={<Link href={href} />}
        >
          開啟
        </Button>
      </div>
    </div>
  )
}

function MusicCard({
  href,
  title,
  detail,
  thumb,
  position,
  length,
  running,
}: Look<"music">) {
  const at = usePosition(`${title}:${position}:${running}`, position, running)
  const done = length ? Math.min(at, length) : at
  return (
    <Link
      data-slot="object-card"
      href={href}
      className={cn(
        frame,
        "flex-row items-center gap-4 px-4 py-3 hover:bg-muted"
      )}
    >
      {thumb ? (
        <Cover src={thumb} className="size-18" />
      ) : (
        <Tile>
          <MusicIcon />
        </Tile>
      )}
      <span className="flex min-w-0 flex-1 flex-col gap-2">
        <Words title={title} detail={detail} />
        {length ? (
          <span className="flex items-center gap-3 text-muted-foreground tabular-nums">
            <Progress
              aria-label="播放進度"
              value={(done / length) * 100}
              className="flex-1 **:data-[slot=progress-track]:h-1"
            />
            {/* The browser's clock runs on from the server's. */}
            <span suppressHydrationWarning>
              {duration(done)} / {duration(length)}
            </span>
          </span>
        ) : (
          <span className="text-muted-foreground">直播</span>
        )}
      </span>
    </Link>
  )
}

function Tile({ children }: { children: React.ReactNode }) {
  return (
    <span
      aria-hidden
      className="flex size-14 shrink-0 items-center justify-center rounded-control bg-muted text-muted-foreground [&_svg]:size-6"
    >
      {children}
    </span>
  )
}
