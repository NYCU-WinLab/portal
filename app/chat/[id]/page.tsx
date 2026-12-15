import { MegaphoneIcon, SettingsIcon, UsersIcon, XIcon } from "lucide-react"
import Link from "next/link"
import { notFound } from "next/navigation"
import { ZodError } from "zod"

import { ChatPane } from "@/components/chat-layout"
import { MemberList } from "@/components/member-list"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { getAnnouncement, isRecentAnnouncement } from "@/lib/actions/bulletin"
import { isAdmin } from "@/lib/actions/authz"
import { listCalls, RING_SECONDS } from "@/lib/actions/calls"
import { getChannel, listMessages } from "@/lib/actions/chat"
import { Refusal, runAction } from "@/lib/actions/define"
import { getInboxThread } from "@/lib/actions/inbox"
import { requireActor } from "@/lib/auth/session"
import { avatarSrc } from "@/lib/avatar-src"

import { TaskControls } from "../../inbox/forms"
import { JoinButton } from "../forms"
import { CallSlot } from "../call-panel"
import { MarkRead } from "../live"
import { ChatScreen, people } from "../screen"
import { CallButton } from "./calls"
import { Messages } from "./messages"
import { Readers } from "./readers"
import { RemoveMyAgent } from "./settings/forms"

export const dynamic = "force-dynamic"

const icon = (href: string, label: string, children: React.ReactNode) => (
  <Button
    variant="ghost"
    size="icon"
    className="size-10"
    aria-label={label}
    render={<Link href={href} prefetch scroll={false} />}
    nativeButton={false}
  >
    {children}
  </Button>
)

export default async function ChannelPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{
    thread?: string
    members?: string
    readers?: string
    m?: string
    f?: string
    call?: string
  }>
}) {
  const { id } = await params
  const {
    thread,
    members: showMembers,
    readers: readersId,
    m,
    f,
    call,
  } = await searchParams
  // ?m=<seq>: a search hit, shown in place and lit once.
  const hit = /^\d{1,15}$/.test(m ?? "") ? Number(m) : undefined
  const onlyAnnouncements = f === "announcements"
  const actor = await requireActor(`/chat/${id}`)
  const refuse = (error: unknown): never => {
    // Not in it, or no such id: the same answer either way.
    if (error instanceof Refusal || error instanceof ZodError) notFound()
    throw error
  }
  const [channel, newest, replies, inboxThread, admin, calls, post, picks] =
    await Promise.all([
      runAction(getChannel, actor, { channel_id: id }).catch(refuse),
      runAction(listMessages, actor, {
        channel_id: id,
        limit: 100,
        announcements_only: onlyAnnouncements,
      }).catch(refuse),
      thread
        ? runAction(listMessages, actor, {
            channel_id: id,
            thread_root_id: thread,
            limit: 200,
          }).catch(() => null)
        : null,
      // A thread may be a task the member is in.
      thread
        ? runAction(getInboxThread, actor, { thread_id: thread }).catch(
            () => null
          )
        : null,
      isAdmin(actor, "portal"),
      // ?call=<id>: the call open in the side pane.
      call
        ? runAction(listCalls, actor, { channel_id: id }).catch(() => null)
        : null,
      // ?readers=<id>: who has read that announcement, for those who may see.
      readersId
        ? runAction(getAnnouncement, actor, { id: readersId }).catch(() => null)
        : null,
      people(actor),
    ])
  const reachable = new Set(picks.map((p) => p.id))
  const open = calls?.calls.find(
    (c) => c.id === call && (c.state === "ringing" || c.state === "active")
  )
  // A main-line hit older than the newest page: the page around it instead,
  // with a way back to the newest.
  const older =
    !thread && hit !== undefined && hit < (newest.messages[0]?.seq ?? 0)
  const main = older
    ? await Promise.all([
        runAction(listMessages, actor, {
          channel_id: id,
          before_seq: hit + 1,
          limit: 50,
          announcements_only: onlyAnnouncements,
        }),
        runAction(listMessages, actor, {
          channel_id: id,
          after_seq: hit,
          limit: 50,
          announcements_only: onlyAnnouncements,
        }),
      ]).then(([before, after]) => ({
        ...newest,
        messages: [...before.messages, ...after.messages],
      }))
    : newest
  // The newest recent announcement the member has not read stays on top.
  const pinned = channel.winlab
    ? main.messages.findLast(
        (m) => m.announcement?.unread && isRecentAnnouncement(m.at)
      )
    : undefined
  const title = channel.kind === "dm" ? channel.name : `# ${channel.name}`
  // The agents reading along in a dm (each member's primary agent) show only
  // in the members pane: beside the other's name they read as a note on it.
  const dmAgents =
    channel.kind === "dm"
      ? channel.members.filter((m) => m.kind === "agent")
      : []
  const lastSeq = main.messages.at(-1)?.seq ?? 0
  const meRow = channel.members.find(
    (m) => m.kind === "member" && m.id === actor.userId
  )
  const me = { id: actor.userId, username: meRow?.handle ?? null }
  const mentions = channel.members
    .filter((m) => m.id !== actor.userId && m.handle)
    .map((m) => ({
      handle: m.handle!,
      name: m.name,
      image: avatarSrc(m.id, m.avatar, m.kind),
      agent:
        m.kind === "agent"
          ? { owner: /\((.*) 的 agent\)$/.exec(m.label)?.[1] ?? "" }
          : undefined,
    }))
  const canSend =
    !channel.archived && (channel.joined || channel.kind === "public")
  const here = `/chat/${id}`
  // Members in person call; agents never do, so a direct message with only
  // an agent has no call.
  const canCall =
    !channel.archived &&
    channel.joined &&
    (channel.kind !== "dm" ||
      channel.members.some((m) => m.kind === "member" && m.id !== actor.userId))

  // The caller of a direct-message call nobody picked up yet ends it after a
  // while, from their page.
  const ringing =
    open?.state === "ringing" && open.started_by?.id === actor.userId
  const aside = open ? (
    <ChatPane
      title={channel.kind === "dm" ? `和 ${channel.name} 通話` : "通話"}
      actions={icon(here, "收起通話", <XIcon />)}
    >
      <CallSlot
        callId={open.id}
        channelId={id}
        ringSeconds={ringing ? RING_SECONDS : undefined}
      />
    </ChatPane>
  ) : replies ? (
    <ChatPane
      title={inboxThread?.subject || replies.messages[0]?.thread_title || "串"}
      actions={icon(here, "關閉", <XIcon />)}
    >
      {inboxThread?.task && (
        <TaskControls
          threadId={inboxThread.id}
          status={inboxThread.task.status}
          dueOn={inboxThread.task.due_on}
        />
      )}
      <Messages
        channelId={id}
        items={replies.messages}
        me={me}
        readSeq={replies.messages.at(-1)?.seq ?? 0}
        thread={thread}
        mentions={mentions}
        placeholder="回覆這個串"
        canSend={!channel.archived && channel.joined}
        highlight={hit}
      />
      {channel.joined && (
        <MarkRead
          channelId={id}
          seq={replies.messages.at(-1)?.seq ?? 0}
          threadRootId={thread}
        />
      )}
    </ChatPane>
  ) : post?.readers && post.channel_id === id ? (
    <ChatPane
      title={post.title}
      actions={icon(
        onlyAnnouncements ? `${here}?f=announcements` : here,
        "關閉",
        <XIcon />
      )}
    >
      <Readers
        key={post.id}
        unread={post.readers.unread}
        read={post.readers.read_by}
      />
    </ChatPane>
  ) : showMembers ? (
    <ChatPane title="成員" actions={icon(here, "關閉", <XIcon />)}>
      {channel.group && (
        <Badge variant="outline">跟著專案群組 {channel.group}</Badge>
      )}
      {channel.winlab && <Badge variant="outline">實驗室成員</Badge>}
      <MemberList
        groups={[
          {
            title: "成員",
            people: channel.members
              .filter((m) => m.kind === "member")
              .map((m) => ({
                id: m.id,
                name: m.name,
                image: avatarSrc(m.id, m.avatar),
                role: m.role === "owner" ? "擁有者" : undefined,
              })),
          },
          {
            title: "Agent",
            people: channel.members
              .filter((m) => m.kind === "agent")
              .map((m) => ({
                id: m.id,
                name: m.name,
                image: avatarSrc(m.id, m.avatar, "agent"),
                agent: { owner: /\((.*) 的 agent\)$/.exec(m.label)?.[1] ?? "" },
              })),
          },
        ].filter((g) => g.people.length)}
      />
      {dmAgents
        .filter((m) => m.owner_id === actor.userId && m.handle)
        .map((m) => (
          <RemoveMyAgent
            key={m.id}
            channelId={id}
            handle={m.handle!}
            label={m.name}
          />
        ))}
    </ChatPane>
  ) : undefined

  return (
    <ChatScreen
      actor={actor}
      current={id}
      view={aside ? "aside" : "conversation"}
      trail={[
        { label: title, href: here, tip: channel.topic ?? title },
        ...(thread
          ? [{ label: "串", href: `${here}?thread=${thread}`, tip: "串" }]
          : []),
      ]}
      aside={aside}
    >
      <ChatPane
        title={title}
        detail={channel.topic ?? undefined}
        actions={
          <>
            {canCall && <CallButton channelId={id} />}
            {channel.winlab &&
              icon(
                onlyAnnouncements ? here : `${here}?f=announcements`,
                onlyAnnouncements ? "看全部訊息" : "只看公告",
                <MegaphoneIcon
                  className={onlyAnnouncements ? "text-primary" : undefined}
                />
              )}
            {icon(`${here}?members=1`, "成員", <UsersIcon />)}
            {channel.kind !== "dm" &&
              icon(`${here}/settings`, "設定", <SettingsIcon />)}
          </>
        }
        footer={
          older ? (
            <Button
              variant="outline"
              render={<Link href={here} />}
              nativeButton={false}
            >
              看最新訊息
            </Button>
          ) : channel.archived ? (
            <p className="text-muted-foreground">頻道已封存</p>
          ) : (
            !channel.joined &&
            channel.kind === "public" && <JoinButton channelId={id} />
          )
        }
      >
        {pinned && !onlyAnnouncements && (
          <Link
            href={`${here}?f=announcements`}
            prefetch
            scroll={false}
            className="flex min-h-10 items-center gap-2 rounded-control bg-muted px-3 font-semibold"
          >
            <MegaphoneIcon aria-hidden className="size-4 shrink-0" />
            <span className="min-w-0 truncate">{pinned.thread_title}</span>
            <span className="ml-auto font-normal text-muted-foreground">
              未讀
            </span>
          </Link>
        )}
        <Messages
          channelId={id}
          items={main.messages}
          me={me}
          announcer={channel.winlab && admin}
          filtered={onlyAnnouncements}
          readSeq={channel.last_read_seq}
          mentions={mentions}
          placeholder={
            channel.kind === "dm"
              ? `傳訊息給 ${channel.name}`
              : `傳訊息到 # ${channel.name}`
          }
          canSend={canSend && !older}
          keep={older || onlyAnnouncements ? undefined : title}
          highlight={thread ? undefined : hit}
          assignable={channel.members.flatMap((m) =>
            m.kind === "member" && reachable.has(m.id)
              ? [{ id: m.id, name: m.name }]
              : []
          )}
        />
        {channel.joined && !older && <MarkRead channelId={id} seq={lastSeq} />}
      </ChatPane>
    </ChatScreen>
  )
}
