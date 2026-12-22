import { MegaphoneIcon, SettingsIcon, UsersIcon, XIcon } from "lucide-react"
import Link from "next/link"
import { notFound, redirect } from "next/navigation"
import { ZodError } from "zod"

import { ChatPane } from "@/components/chat-layout"
import { MemberList } from "@/components/member-list"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { getAnnouncement } from "@/lib/actions/bulletin"
import { listAgents } from "@/lib/actions/agents"
import { RING_SECONDS } from "@/lib/actions/call-cards"
import { getCallRecordings } from "@/lib/actions/call-extras"
import { listCalls } from "@/lib/actions/calls"
import { listMessages } from "@/lib/actions/chat"
import { Refusal, runAction } from "@/lib/actions/define"
import { requireActor } from "@/lib/auth/session"
import { avatarSrc } from "@/lib/avatar-src"
import { removable } from "@/lib/chat/removable"
import { shownName } from "@/lib/chat/shown-name"

import { CallSlot } from "../call-panel"
import { readConversation } from "../conversation"
import { ChatScreen } from "../screen"
import { CallButton } from "./calls"
import { AddMembers, ChannelSettings } from "./channel-settings"
import {
  Conversation,
  conversationFooter,
  ConversationTitle,
} from "./conversation"
import { MemberActions } from "./member-actions"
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
  const [
    { channel, main, admin, picks, canRename, shown },
    calls,
    post,
    recorded,
  ] = await Promise.all([
    readConversation(actor, id, { hit, onlyAnnouncements }).catch(refuse),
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
  ])
  const owner = channel.role === "owner" || admin
  const open = calls?.calls.find(
    (c) => c.id === call && (c.state === "ringing" || c.state === "active")
  )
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
      trail={[
        { label: shown.title, href: here, tip: shown.topic ?? shown.title },
      ]}
      aside={aside}
    >
      <ChatPane
        title={<ConversationTitle shown={shown} />}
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
        footer={conversationFooter(shown)}
      >
        <Conversation shown={shown} />
      </ChatPane>
    </ChatScreen>
  )
}
