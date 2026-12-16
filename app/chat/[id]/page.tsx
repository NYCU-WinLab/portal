import { MegaphoneIcon, SettingsIcon, UsersIcon, XIcon } from "lucide-react"
import Link from "next/link"
import { notFound, redirect } from "next/navigation"
import { ZodError } from "zod"

import { ChatPane } from "@/components/chat-layout"
import { MemberList } from "@/components/member-list"
import { NameLine } from "@/components/name-line"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { getAnnouncement, isRecentAnnouncement } from "@/lib/actions/bulletin"
import { listAgents } from "@/lib/actions/agents"
import { isAdmin } from "@/lib/actions/authz"
import { RING_SECONDS } from "@/lib/actions/call-cards"
import { getCallRecordings } from "@/lib/actions/call-extras"
import { listCalls } from "@/lib/actions/calls"
import { readCards, withoutCards } from "@/lib/actions/cards"
import { getChannel, listMessages, SELF_NOTE } from "@/lib/actions/chat"
import { Refusal, runAction } from "@/lib/actions/define"
import { requireActor } from "@/lib/auth/session"
import { avatarSrc } from "@/lib/avatar-src"
import { removable } from "@/lib/chat/removable"
import { shownName } from "@/lib/chat/shown-name"
import { filesConfigured } from "@/lib/files"

import { JoinButton } from "../forms"
import { CallSlot } from "../call-panel"
import { MarkRead } from "../live"
import { ChatScreen, people } from "../screen"
import { CallButton } from "./calls"
import { AddMembers, ChannelSettings } from "./channel-settings"
import { MemberActions } from "./member-actions"
import { Messages } from "./messages"
import { Readers } from "./readers"
import { Recordings } from "./recordings"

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
    settings?: string
    readers?: string
    m?: string
    f?: string
    call?: string
    recording?: string
    poll?: string
  }>
}) {
  const { id } = await params
  const {
    thread,
    members: showMembers,
    settings: showSettings,
    readers: readersId,
    m,
    f,
    call,
    recording,
    poll: pollId,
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
  // ?thread=<message>: a task or an inbox message, from a list, a mail or an
  // old link. It opens in place on the timeline, like a search hit.
  if (thread) {
    const { messages } = await runAction(listMessages, actor, {
      channel_id: id,
      thread_root_id: thread,
      after_seq: 0,
      limit: 1,
    }).catch(refuse)
    redirect(`/chat/${id}?m=${hit ?? messages[0]?.seq ?? ""}`)
  }
  const [channel, newest, admin, calls, post, recorded, picks] =
    await Promise.all([
      runAction(getChannel, actor, { channel_id: id }).catch(refuse),
      runAction(listMessages, actor, {
        channel_id: id,
        limit: 100,
        announcements_only: onlyAnnouncements,
      }).catch(refuse),
      isAdmin(actor, "portal"),
      // ?call=<id>: the call open in the side pane.
      call
        ? runAction(listCalls, actor, { channel_id: id }).catch(() => null)
        : null,
      // ?readers=<id>: who has read that announcement, for those who may see.
      readersId
        ? runAction(getAnnouncement, actor, { id: readersId }).catch(() => null)
        : null,
      // ?recording=<id>: a recorded call's video and summary.
      recording
        ? runAction(getCallRecordings, actor, { call_id: recording }).catch(
            (error) => (error instanceof Refusal ? null : "failed")
          )
        : null,
      people(actor),
    ])
  const reachable = new Set(picks.map((p) => p.id))
  const owner = channel.role === "owner" || admin
  const open = calls?.calls.find(
    (c) => c.id === call && (c.state === "ringing" || c.state === "active")
  )
  // A hit older than the newest page: the page around it instead,
  // with a way back to the newest.
  const older = hit !== undefined && hit < (newest.messages[0]?.seq ?? 0)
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
  // ?poll=<message>: who voted for what, also when newer messages have pushed
  // the poll off this page.
  const polled = pollId
    ? (main.messages.find((m) => m.id === pollId) ??
      (await runAction(listMessages, actor, {
        channel_id: id,
        thread_root_id: pollId,
        after_seq: 0,
        limit: 1,
      }).then(
        ({ messages }) => messages[0],
        () => undefined
      )))
    : undefined
  // Each card as this member may see it. Their own messages keep the text as
  // written, to edit; in the others a link gives way to its card.
  const cards = await readCards(
    actor,
    main.messages.flatMap((m) => m.refs)
  )
  const items = main.messages.map((m) => ({
    ...m,
    // A poll's body is its question, shown whole.
    body: m.poll ? m.body : withoutCards(m.body, m.refs),
    ...(m.refs.length > 0 &&
      m.author?.kind === "member" &&
      m.author.id === actor.userId && { written: m.body }),
  }))
  // The newest recent announcement the member has not read stays on top.
  const pinned = channel.winlab
    ? main.messages.findLast(
        (m) => m.announcement?.unread && isRecentAnnouncement(m.at)
      )
    : undefined
  const title = channel.kind === "dm" ? channel.name : `# ${channel.name}`
  // Who a dm is with, by name and note, as its list row shows them.
  const peer = channel.peer && shownName(channel.peer)
  const lastSeq = main.messages.at(-1)?.seq ?? 0
  const opened = main.messages.find((m) => m.seq === hit)
  const meRow = channel.members.find(
    (m) => m.kind === "member" && m.id === actor.userId
  )
  const me = {
    id: actor.userId,
    username: meRow?.handle ?? null,
    name: meRow?.display_name ?? "",
    avatar: meRow?.avatar ?? null,
  }
  const mentions = channel.members
    .filter((m) => m.id !== actor.userId && m.handle)
    .map((m) => ({
      handle: m.handle!,
      ...shownName(m),
      image: avatarSrc(m.id, m.avatar, m.kind),
    }))
  const called = Object.fromEntries(
    channel.members.flatMap((m) =>
      m.handle ? [[m.handle.toLowerCase(), m.display_name]] : []
    )
  )
  // Anyone in the channel may rename anyone in it.
  const canRename = channel.joined && !channel.archived
  const row = (m: (typeof channel.members)[number]) => ({
    id: m.id,
    ...shownName(m),
    image: avatarSrc(m.id, m.avatar, m.kind),
    action: canRename ? (
      <MemberActions
        channelId={id}
        who={m}
        remove={removable(channel, m, {
          id: actor.userId,
          owner,
        })}
      />
    ) : undefined,
  })
  // Who can be added from the members panel. A project channel follows its
  // Keycloak group: only agents of people in it can be added by hand.
  const addable =
    showMembers && channel.joined && !channel.archived
      ? await (async () => {
          const inIt = new Set(
            channel.members.map((m) =>
              m.kind === "agent" ? `@${m.handle}` : m.id
            )
          )
          if (channel.group === null)
            return picks.filter((p) => !inIt.has(p.id))
          const peopleIn = new Set(
            channel.members.flatMap((m) => (m.kind === "member" ? [m.id] : []))
          )
          const { agents } = await runAction(listAgents, actor, {})
          const ownersIn = new Set(
            agents.flatMap((a) =>
              peopleIn.has(a.owner.id) ? [`@${a.handle}`] : []
            )
          )
          return picks.filter((p) => !inIt.has(p.id) && ownersIn.has(p.id))
        })()
      : []
  // Who read an announcement, by the names of this channel.
  const names = new Map(channel.members.map((m) => [m.id, shownName(m)]))
  const asHere = <T extends { id: string; name: string }>(p: T) => ({
    ...p,
    ...names.get(p.id),
  })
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
  ) : recorded ? (
    <ChatPane title="通話錄影" actions={icon(here, "關閉", <XIcon />)}>
      <Recordings found={recorded} />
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
        unread={post.readers.unread.map(asHere)}
        read={post.readers.read_by.map(asHere)}
      />
    </ChatPane>
  ) : polled?.poll ? (
    <ChatPane title={polled.body} actions={icon(here, "關閉", <XIcon />)}>
      <MemberList
        groups={polled.poll.options.map((o) => ({
          title: o.text,
          people: o.people.map((p) => ({
            id: p.id,
            ...shownName(p),
            image: avatarSrc(p.id, p.avatar),
          })),
        }))}
      />
    </ChatPane>
  ) : showSettings && channel.kind !== "dm" ? (
    <ChatPane title="設定" actions={icon(here, "關閉", <XIcon />)}>
      <ChannelSettings
        channelId={id}
        name={channel.name}
        topic={channel.topic ?? ""}
        notify={channel.joined ? (channel.notify ?? "all") : null}
        group={channel.group}
        joined={channel.joined}
        owner={owner}
        archived={channel.archived}
      />
    </ChatPane>
  ) : showMembers ? (
    <ChatPane
      title="成員"
      actions={
        <>
          {addable.length > 0 && (
            <AddMembers channelId={id} members={addable} />
          )}
          {icon(here, "關閉", <XIcon />)}
        </>
      }
    >
      {channel.group && (
        <Badge variant="outline">跟著專案群組 {channel.group}</Badge>
      )}
      {channel.winlab && <Badge variant="outline">實驗室成員</Badge>}
      <MemberList
        groups={[
          {
            title: "成員",
            people: channel.members.filter((m) => m.kind === "member").map(row),
          },
          {
            title: "Agent",
            people: channel.members.filter((m) => m.kind === "agent").map(row),
          },
        ].filter((g) => g.people.length)}
      />
    </ChatPane>
  ) : undefined

  return (
    <ChatScreen
      actor={actor}
      current={id}
      view={aside ? "aside" : "conversation"}
      trail={[{ label: title, href: here, tip: channel.topic ?? title }]}
      aside={aside}
    >
      <ChatPane
        title={
          peer ? (
            <NameLine
              name={peer.name}
              original={peer.original}
              owner={peer.agent?.owner}
              note={channel.peer?.self ? SELF_NOTE : null}
            />
          ) : (
            title
          )
        }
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
              icon(`${here}?settings=1`, "設定", <SettingsIcon />)}
          </>
        }
        footer={
          channel.archived ? (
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
          items={items}
          cards={cards}
          me={me}
          announcer={channel.winlab && admin}
          filtered={onlyAnnouncements}
          readSeq={channel.last_read_seq}
          mentions={mentions}
          placeholder={
            channel.peer?.self
              ? "傳訊息給自己"
              : channel.kind === "dm"
                ? `傳訊息給 ${channel.name}`
                : `傳訊息到 # ${channel.name}`
          }
          canSend={canSend}
          cloud={filesConfigured()}
          called={called}
          renamable={canRename ? channel.members.map((m) => m.id) : []}
          older={older}
          keep={older || onlyAnnouncements ? undefined : title}
          highlight={hit}
          dm={channel.kind === "dm"}
          assignable={channel.members.flatMap((m) =>
            m.kind === "member" && reachable.has(m.id)
              ? [{ id: m.id, ...shownName(m) }]
              : []
          )}
        />
        {channel.joined &&
          (older ? (
            // Away from the newest, only the message opened and its replies
            // are read: the ones in between were not on screen.
            opened && (
              <MarkRead
                channelId={id}
                seq={lastSeq}
                threadRootId={opened.thread_root_id ?? opened.id}
              />
            )
          ) : (
            <MarkRead channelId={id} seq={lastSeq} />
          ))}
      </ChatPane>
    </ChatScreen>
  )
}
