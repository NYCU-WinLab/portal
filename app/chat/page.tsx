import Link from "next/link"

import { EmptyState } from "@/components/empty-state"
import {
  Focus,
  FocusHighlight,
  FocusLabel,
  FocusTitle,
} from "@/components/focus"
import { PageHeader } from "@/components/page-header"
import { PortalShell } from "@/components/portal-shell"
import { Badge } from "@/components/ui/badge"
import { listMembers } from "@/lib/actions/admins"
import { listChannels } from "@/lib/actions/chat"
import { runAction } from "@/lib/actions/define"
import { requireActor } from "@/lib/auth/session"

import { when } from "../inbox/when"
import { JoinButton, NewChannel, NewDm } from "./forms"
import { ChatLive } from "./live"
import { chatNav, chatPage } from "./nav"

export const dynamic = "force-dynamic"

type Row = Awaited<ReturnType<typeof listChannels.run>>["channels"][number]

function ChannelRow({ c }: { c: Row }) {
  const unread =
    c.notify === "none" ? 0 : c.notify === "mentions" ? c.mentions : c.unread
  return (
    <li className="border-b border-border">
      <Link
        href={`/chat/${c.id}`}
        prefetch
        className="flex min-h-14 items-center gap-4 py-2 hover:bg-muted/50"
      >
        <span
          aria-label={unread ? "未讀" : undefined}
          className={
            unread
              ? "size-2 shrink-0 rounded-full bg-primary"
              : "size-2 shrink-0"
          }
        />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className={unread ? "truncate font-medium" : "truncate"}>
            {c.kind === "dm" ? c.name : `# ${c.name}`}
          </span>
          {c.topic && (
            <span className="truncate text-muted-foreground">{c.topic}</span>
          )}
        </span>
        {c.mentions > 0 && <Badge>@{c.mentions}</Badge>}
        {unread > 0 && c.mentions === 0 && (
          <span className="shrink-0 text-muted-foreground tabular-nums">
            {unread}
          </span>
        )}
        <span className="w-12 shrink-0 text-right text-muted-foreground tabular-nums">
          {c.last_at && when(new Date(c.last_at))}
        </span>
      </Link>
    </li>
  )
}

export default async function ChatPage() {
  const actor = await requireActor("/chat")
  const [{ channels, browse }, members] = await Promise.all([
    runAction(listChannels, actor, {}),
    runAction(listMembers, actor, {}),
  ])
  const others = members.filter((m) => m.id !== actor.userId)
  const dms = channels.filter((c) => c.kind === "dm")
  const rooms = channels.filter((c) => c.kind !== "dm")
  const unread = channels.filter(
    (c) =>
      (c.notify === "all"
        ? c.unread
        : c.notify === "mentions"
          ? c.mentions
          : 0) > 0
  ).length

  return (
    <PortalShell page={chatPage} nav={chatNav}>
      <ChatLive />
      <div className="flex flex-col gap-12">
        <PageHeader
          title="對話"
          actions={
            <>
              <NewChannel members={others} />
              <NewDm members={others} />
            </>
          }
        />
        {channels.length > 0 && (
          <Focus>
            <FocusLabel>有新訊息</FocusLabel>
            <FocusTitle>
              <FocusHighlight>{unread}</FocusHighlight> 個對話
            </FocusTitle>
          </Focus>
        )}
        {channels.length === 0 && <EmptyState noun="對話" />}
        {dms.length > 0 && (
          <section className="flex flex-col gap-2">
            <h2 className="font-semibold">私訊</h2>
            <ul className="flex stagger-rise flex-col">
              {dms.map((c) => (
                <ChannelRow key={c.id} c={c} />
              ))}
            </ul>
          </section>
        )}
        {rooms.length > 0 && (
          <section className="flex flex-col gap-2">
            <h2 className="font-semibold">頻道</h2>
            <ul className="flex stagger-rise flex-col">
              {rooms.map((c) => (
                <ChannelRow key={c.id} c={c} />
              ))}
            </ul>
          </section>
        )}
        {browse.length > 0 && (
          <section className="flex flex-col gap-2">
            <h2 className="font-semibold">其他公開頻道</h2>
            <ul className="flex flex-col">
              {browse.map((b) => (
                <li
                  key={b.id}
                  className="flex min-h-14 items-center gap-4 border-b border-border py-2"
                >
                  <Link
                    href={`/chat/${b.id}`}
                    prefetch
                    className="flex min-w-0 flex-1 flex-col hover:text-foreground"
                  >
                    <span className="truncate"># {b.name}</span>
                    {b.topic && (
                      <span className="truncate text-muted-foreground">
                        {b.topic}
                      </span>
                    )}
                  </Link>
                  <JoinButton channelId={b.id} />
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </PortalShell>
  )
}
