import { HashIcon, ListTodoIcon } from "lucide-react"

import {
  ChannelItem,
  ChannelList,
  ChannelSection,
} from "@/components/channel-list"
import { ChatLayout, type ChatView } from "@/components/chat-layout"
import { NameLine } from "@/components/name-line"
import { PortalShell } from "@/components/portal-shell"
import { Badge } from "@/components/ui/badge"
import { listCalls } from "@/lib/actions/calls"
import { listChannels } from "@/lib/actions/chat"
import { type Actor, runAction } from "@/lib/actions/define"
import { listMyInbox } from "@/lib/actions/inbox"
import { type TaskStatus, taskStatusLabel } from "@/lib/inbox-labels"
import { avatarSrc } from "@/lib/avatar-src"
import { SELF_NOTE } from "@/lib/chat/shown-name"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"

import { iosAppChatUrl, iosAppInstallUrl } from "@/lib/ios-app"
import { listPushDevices } from "@/lib/actions/push"
import { pushPublicKey } from "@/lib/web-push"

import { ChannelRow } from "./channel-row"
import { ChannelFilter, NewChannel, NewDm } from "./forms"
import { ChatLive } from "./live"
import { chatNav, chatPage } from "./nav"
import { AppAsk } from "./app-ask"
import { people } from "./people"
import { PushAsk } from "./push-ask"

export const taskBadge: Record<
  TaskStatus,
  "default" | "muted" | "warning" | "success" | "outline"
> = {
  open: "outline",
  doing: "default",
  blocked: "warning",
  done: "success",
  cancelled: "muted",
}

// Every chat page: the channel pane on the left (or the whole screen on a
// phone at /chat), the page's own panes beside it. show=tasks turns the list
// into the member's tasks.
export async function ChatScreen({
  actor,
  current,
  show = "all",
  view,
  trail,
  aside,
  children,
}: {
  actor: Actor
  current?: string
  show?: "all" | "tasks"
  view: ChatView
  trail?: { label: string; href: string; tip: string }[]
  aside?: React.ReactNode
  children: React.ReactNode
}) {
  const installUrl = iosAppInstallUrl()
  const [
    { channels, browse, self_dm, stanny_dm },
    tasks,
    picks,
    { calls },
    devices,
  ] = await Promise.all([
    runAction(listChannels, actor, {}),
    show === "tasks"
      ? runAction(listMyInbox, actor, { kind: "task", limit: 100 })
      : null,
    people(actor),
    runAction(listCalls, actor, {}).catch(() => ({ calls: [] })),
    installUrl ? runAction(listPushDevices, actor, {}) : null,
  ])
  // A call going on: a green dot and how many are in it.
  const inCall = new Map(calls.map((c) => [c.channel_id, c.in_call.length]))
  const callMark = (id: string) => {
    const n = inCall.get(id)
    if (n === undefined) return undefined
    return (
      <span
        aria-label={n ? `通話中，${n} 人` : "通話中"}
        className="flex shrink-0 items-center gap-1 text-success tabular-nums"
      >
        <span aria-hidden className="size-2 rounded-full bg-success" />
        {n > 0 && n}
      </span>
    )
  }
  // WinLab, where the lab's announcements are, comes first.
  const rooms = channels
    .filter((c) => c.kind !== "dm")
    .sort((a, b) => Number(b.winlab) - Number(a.winlab))
  const dms = channels.filter((c) => c.kind === "dm")

  return (
    <PortalShell page={chatPage} trail={trail} nav={chatNav} layout="fill">
      <ChatLive channelId={current} />
      <ChatLayout
        view={view}
        aside={aside}
        channels={
          <ChannelList>
            {installUrl && (
              <AppAsk
                installUrl={installUrl}
                openUrl={iosAppChatUrl(current)}
                installed={!!devices?.devices.some((d) => d.kind === "app")}
              />
            )}
            {pushPublicKey() && <PushAsk publicKey={pushPublicKey()!} />}
            <ChannelFilter show={show} />
            {show === "tasks" ? (
              <ChannelSection title="工作">
                {tasks!.threads.length === 0 && (
                  <li className="px-3 py-2 text-muted-foreground">
                    還沒有工作
                  </li>
                )}
                {tasks!.threads.map((t) => (
                  <ChannelItem
                    key={t.id}
                    href={`/chat/${t.channel_id}?thread=${t.id}`}
                    icon={<ListTodoIcon />}
                    label={t.subject}
                    unread={t.unread}
                    detail={[
                      t.from?.name ?? "已離開的成員",
                      t.task?.due_on &&
                        `${t.task.due_on.slice(5).replace("-", "/")} 截止`,
                    ]
                      .filter(Boolean)
                      .join("，")}
                    end={
                      t.task && (
                        <Badge variant={taskBadge[t.task.status]}>
                          {taskStatusLabel[t.task.status]}
                        </Badge>
                      )
                    }
                  />
                ))}
              </ChannelSection>
            ) : (
              <>
                <ChannelSection
                  title="頻道"
                  action={<NewChannel members={picks} />}
                >
                  {rooms.map((c) => (
                    <ChannelRow
                      key={c.id}
                      channel={c}
                      current={c.id === current}
                      end={callMark(c.id)}
                    />
                  ))}
                </ChannelSection>
                <ChannelSection
                  title="私訊"
                  action={
                    <NewDm
                      members={picks}
                      recent={dms.flatMap((c) =>
                        c.peer?.kind === "member"
                          ? [c.peer.id]
                          : c.peer?.handle
                            ? [`@${c.peer.handle}`]
                            : []
                      )}
                    />
                  }
                >
                  {dms.map((c) => (
                    <ChannelRow
                      key={c.id}
                      channel={c}
                      current={c.id === current}
                      end={callMark(c.id)}
                    />
                  ))}
                  {[
                    // Stanny's dm and one's own dm (issues 596, 635) are listed
                    // before they exist: the first visit opens them through
                    // a route handler, so never prefetched.
                    { href: "/chat/stanny", dm: stanny_dm, note: null },
                    { href: "/chat/self", dm: self_dm, note: SELF_NOTE },
                  ].map(
                    ({ href, dm, note }) =>
                      dm &&
                      dm.id === null && (
                        <ChannelItem
                          key={href}
                          href={href}
                          prefetch={false}
                          icon={
                            <Avatar aria-hidden className="-my-1">
                              {dm.peer.avatar && (
                                <AvatarImage
                                  src={avatarSrc(
                                    dm.peer.id,
                                    dm.peer.avatar,
                                    dm.peer.kind
                                  )!}
                                  alt=""
                                />
                              )}
                              <AvatarFallback>
                                {Array.from(dm.name.trim())[0] ?? "?"}
                              </AvatarFallback>
                            </Avatar>
                          }
                          label={
                            <NameLine name={dm.peer.display_name} note={note} />
                          }
                        />
                      )
                  )}
                </ChannelSection>
                {browse.length > 0 && (
                  <ChannelSection title="其他公開頻道">
                    {browse.map((b) => (
                      <ChannelItem
                        key={b.id}
                        href={`/chat/${b.id}`}
                        icon={<HashIcon />}
                        label={b.name}
                        detail={b.topic ?? undefined}
                        current={b.id === current}
                      />
                    ))}
                  </ChannelSection>
                )}
              </>
            )}
          </ChannelList>
        }
      >
        {children}
      </ChatLayout>
    </PortalShell>
  )
}
