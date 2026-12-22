"use client"

import { ArrowLeftIcon, SquareArrowOutUpRightIcon } from "lucide-react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import * as React from "react"

import { ChannelList } from "@/components/channel-list"
import type { ChatView } from "@/components/chat-bubble"
import { type ChatPlace, ChatPlaceProvider } from "@/components/chat-place"
import { WindowFrame } from "@/components/window-frame"
import { Button } from "@/components/ui/button"
import { TooltipProvider } from "@/components/ui/tooltip"

import {
  Conversation,
  conversationFooter,
  ConversationTitle,
} from "./[id]/conversation"
import { clock, day } from "./[id]/text"
import { ChannelRow, type ListedChannel, unreadOf } from "./channel-row"
import type { ShownConversation } from "./conversation"
import { ChatLive } from "./live"

// Chat in a window over another page (components/chat-bubble.tsx): the list
// of conversations by time, or one of them. The same parts as the chat
// pages, reading through routes instead of the page, so the page under it
// stays as it is.

const CHANNEL = /^\/chat\/([0-9a-f-]{36})$/

type Read<T> = {
  data: T | undefined
  /** Why there is nothing to show. */
  error: "gone" | "failed" | null
  read: () => Promise<void>
}

/** What a route answers, read again on demand. Answers overlap: an older one
 * never replaces a newer one. */
function useRead<T>(url: string, first?: T): Read<T> {
  const [data, setData] = React.useState<T | undefined>(first)
  const [error, setError] = React.useState<Read<T>["error"]>(null)
  const asked = React.useRef(0)
  const taken = React.useRef(0)
  const read = React.useCallback(async () => {
    const turn = ++asked.current
    let next: T | undefined
    let wrong: Read<T>["error"] = null
    try {
      const res = await fetch(url, { cache: "no-store" })
      if (res.status === 404) wrong = "gone"
      // Signed out meanwhile, the answer is the sign-in page.
      else if (!res.ok || res.redirected) wrong = "failed"
      else next = (await res.json()) as T
    } catch {
      wrong = "failed"
    }
    if (turn < taken.current) return
    taken.current = turn
    setError(wrong)
    if (next !== undefined) setData(next)
  }, [url])
  React.useEffect(() => {
    const timer = setTimeout(() => void read(), 0)
    return () => clearTimeout(timer)
  }, [read])
  return { data, error, read }
}

/** The list as last read, so going back to it shows it at once. */
let lastList: ListedChannel[] | undefined

export function ChatWindow({
  view,
  takeFocus,
  onView,
  onClose,
  onLeave,
}: {
  view: ChatView
  /** The member just opened it or went somewhere in it. */
  takeFocus: boolean
  onView: (view: ChatView) => void
  /** Closed here: the focus goes back to the button. */
  onClose: () => void
  /** On the way to a chat page. */
  onLeave: () => void
}) {
  const box = React.useRef<HTMLDivElement>(null)
  return (
    <TooltipProvider>
      <WindowFrame ref={box} label="聊天" onClose={onClose}>
        {view.id ? (
          <OneConversation
            key={`${view.id}:${view.hit ?? ""}`}
            id={view.id}
            hit={view.hit}
            box={box}
            takeFocus={takeFocus}
            onView={onView}
            onLeave={onLeave}
          />
        ) : (
          <Recent
            box={box}
            takeFocus={takeFocus}
            onView={onView}
            onLeave={onLeave}
          />
        )}
      </WindowFrame>
    </TooltipProvider>
  )
}

function Head({
  title,
  href,
  onBack,
  onLeave,
}: {
  title: React.ReactNode
  /** The same in chat. */
  href: string
  onBack?: () => void
  onLeave: () => void
}) {
  return (
    <header className="flex h-12 shrink-0 items-center gap-1 border-b border-border px-1">
      {onBack && (
        <Button
          variant="ghost"
          size="icon"
          aria-label="回到對話列表"
          onClick={onBack}
        >
          <ArrowLeftIcon />
        </Button>
      )}
      <h2 className="min-w-0 flex-1 truncate font-semibold first:pl-3">
        {title}
      </h2>
      <Button
        variant="ghost"
        size="icon"
        aria-label="在 Chat 開啟"
        nativeButton={false}
        render={<Link href={href} onNavigate={onLeave} />}
      >
        <SquareArrowOutUpRightIcon />
      </Button>
    </header>
  )
}

function Failed({ error, read }: Pick<Read<unknown>, "error" | "read">) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 text-muted-foreground">
      <p role="alert">{error === "gone" ? "找不到這個對話" : "讀不到訊息"}</p>
      {error === "failed" && (
        <Button variant="outline" onClick={() => void read()}>
          再試一次
        </Button>
      )}
    </div>
  )
}

type Part = {
  box: React.RefObject<HTMLDivElement | null>
  takeFocus: boolean
  onView: (view: ChatView) => void
  onLeave: () => void
}

const when = (at: string) =>
  day(at) === day(new Date().toISOString())
    ? clock(at)
    : day(at).replace(/^\d+\//, "")

/** Who said what last. In a direct message the other one needs no name. */
const lastLine = ({ kind, last }: ListedChannel) => {
  if (!last) return undefined
  const text = last.text || "圖片或檔案"
  const who = last.mine ? "你" : kind === "dm" ? null : last.author
  return who ? `${who}：${text}` : text
}

function Recent({ box, takeFocus, onView, onLeave }: Part) {
  const { data, error, read } = useRead("/api/chat/recent", lastList)
  React.useEffect(() => {
    lastList = data
  }, [data])
  React.useEffect(() => {
    if (takeFocus) box.current?.focus()
  }, [box, takeFocus])
  const place = React.useMemo<ChatPlace>(
    () => ({
      refresh: () => void read(),
      settled: read,
      go: () => {},
      page: false,
    }),
    [read]
  )
  // Newest first already; what waits for the member goes on top.
  const rows = data && [
    ...data.filter((c) => unreadOf(c)),
    ...data.filter((c) => !unreadOf(c)),
  ]
  return (
    <ChatPlaceProvider value={place}>
      <ChatLive />
      <Head title="Chat" href="/chat" onLeave={onLeave} />
      {rows?.length ? (
        <div className="min-h-0 flex-1 overflow-y-auto p-1">
          <ChannelList className="pb-0">
            <ul aria-label="對話">
              {rows.map((c) => (
                <ChannelRow
                  key={c.id}
                  channel={c}
                  prefetch={false}
                  alert
                  time={c.last_at ? when(c.last_at) : ""}
                  detail={lastLine(c)}
                  onNavigate={(event) => {
                    event.preventDefault()
                    onView({ id: c.id })
                  }}
                />
              ))}
            </ul>
          </ChannelList>
        </div>
      ) : error ? (
        <Failed error={error} read={read} />
      ) : rows ? (
        <p className="flex flex-1 items-center justify-center text-muted-foreground">
          還沒有對話
        </p>
      ) : (
        <div aria-busy className="flex-1" />
      )}
    </ChatPlaceProvider>
  )
}

function OneConversation({
  id,
  hit,
  box,
  takeFocus,
  onView,
  onLeave,
}: Part & { id: string; hit?: number }) {
  const router = useRouter()
  const { data, error, read } = useRead<ShownConversation>(
    `/api/chat/conversations/${id}${hit === undefined ? "" : `?m=${hit}`}`
  )
  const latest = React.useRef({ onView, onLeave })
  React.useEffect(() => {
    latest.current = { onView, onLeave }
  })
  const place = React.useMemo<ChatPlace>(
    () => ({
      refresh: () => void read(),
      settled: read,
      // A conversation, or a message in one, opens here. What needs a side
      // pane (a call, who has read, who voted) opens in chat.
      go: (href) => {
        const { pathname, searchParams } = new URL(href, location.origin)
        const to = CHANNEL.exec(pathname)?.[1]
        const seq = searchParams.get("m")
        searchParams.delete("m")
        if (to && !searchParams.size)
          return latest.current.onView({
            id: to,
            hit: seq ? Number(seq) : undefined,
          })
        latest.current.onLeave()
        router.push(href)
      },
      page: false,
    }),
    [read, router]
  )
  const ready = data !== undefined
  React.useEffect(() => {
    if (!takeFocus) return
    const text = ready && box.current?.querySelector("textarea")
    ;(text || box.current)?.focus()
  }, [box, ready, takeFocus])
  const footer = data && conversationFooter(data)
  return (
    <ChatPlaceProvider value={place}>
      <ChatLive channelId={id} />
      <Head
        title={data && <ConversationTitle shown={data} />}
        href={`/chat/${id}`}
        onBack={() => onView({})}
        onLeave={onLeave}
      />
      {error === "gone" || (error && !data) ? (
        <Failed error={error} read={read} />
      ) : data ? (
        <div className="flex min-h-0 flex-1 flex-col px-2 pb-2">
          <Conversation shown={data} />
          {footer}
        </div>
      ) : (
        <div aria-busy className="flex-1" />
      )}
    </ChatPlaceProvider>
  )
}
