import type * as React from "react"

import { isAdmin } from "@/lib/actions/authz"
import { isRecentAnnouncement } from "@/lib/actions/bulletin"
import { readCards, withoutCards } from "@/lib/actions/cards"
import { getChannel, listMessages } from "@/lib/actions/chat"
import { type Actor, runAction } from "@/lib/actions/define"
import { avatarSrc } from "@/lib/avatar-src"
import { shownName } from "@/lib/chat/shown-name"
import { filesConfigured } from "@/lib/files"

import type { Messages } from "./[id]/messages"
import { people } from "./people"

/** One conversation as its page and the chat window show it. */
export type ShownConversation = {
  id: string
  title: string
  topic: string | null
  /** Who a dm is with, by name and note, as its list row shows them. */
  peer: (ReturnType<typeof shownName> & { self: boolean }) | null
  archived: boolean
  joined: boolean
  canJoin: boolean
  /** The newest recent announcement the member has not read. */
  pinned: string | null
  messages: Omit<React.ComponentProps<typeof Messages>, "channelId">
  /** How far the member has read once it is on screen. */
  read: { seq: number; threadRootId?: string } | null
}

/** Reads a conversation as the member may see it. `shown` is all of it that
 * goes to the browser; the rest is for the page's side panes. A Refusal is
 * the caller's to answer. */
export async function readConversation(
  actor: Actor,
  id: string,
  {
    hit,
    onlyAnnouncements = false,
  }: {
    /** The seq of a message to show in its place, such as a search hit. */
    hit?: number
    onlyAnnouncements?: boolean
  } = {}
) {
  const [channel, newest, admin, picks] = await Promise.all([
    runAction(getChannel, actor, { channel_id: id }),
    runAction(listMessages, actor, {
      channel_id: id,
      limit: 100,
      announcements_only: onlyAnnouncements,
    }),
    isAdmin(actor, "portal"),
    people(actor),
  ])
  const reachable = new Set(picks.map((p) => p.id))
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
  const pinned =
    channel.winlab && !onlyAnnouncements
      ? main.messages.findLast(
          (m) => m.announcement?.unread && isRecentAnnouncement(m.at)
        )
      : undefined
  const title = channel.kind === "dm" ? channel.name : `# ${channel.name}`
  const lastSeq = main.messages.at(-1)?.seq ?? 0
  const opened = main.messages.find((m) => m.seq === hit)
  const meRow = channel.members.find(
    (m) => m.kind === "member" && m.id === actor.userId
  )
  // Anyone in the channel may rename anyone in it.
  const canRename = channel.joined && !channel.archived
  const shown: ShownConversation = {
    id,
    title,
    topic: channel.topic,
    peer: channel.peer && {
      ...shownName(channel.peer),
      self: channel.peer.self,
    },
    archived: channel.archived,
    joined: channel.joined,
    canJoin: !channel.archived && !channel.joined && channel.kind === "public",
    pinned: pinned?.thread_title ?? null,
    messages: {
      items,
      cards,
      me: {
        id: actor.userId,
        username: meRow?.handle ?? null,
        name: meRow?.display_name ?? "",
        avatar: meRow?.avatar ?? null,
      },
      announcer: channel.winlab && admin,
      filtered: onlyAnnouncements,
      readSeq: channel.last_read_seq,
      mentions: channel.members
        .filter((m) => m.id !== actor.userId && m.handle)
        .map((m) => ({
          handle: m.handle!,
          ...shownName(m),
          image: avatarSrc(m.id, m.avatar, m.kind),
        })),
      placeholder: channel.peer?.self
        ? "傳訊息給自己"
        : channel.kind === "dm"
          ? `傳訊息給 ${channel.name}`
          : `傳訊息到 # ${channel.name}`,
      canSend:
        !channel.archived && (channel.joined || channel.kind === "public"),
      cloud: filesConfigured(),
      called: Object.fromEntries(
        channel.members.flatMap((m) =>
          m.handle ? [[m.handle.toLowerCase(), m.display_name]] : []
        )
      ),
      renamable: canRename ? channel.members.map((m) => m.id) : [],
      older,
      keep: older || onlyAnnouncements ? undefined : title,
      highlight: hit,
      dm: channel.kind === "dm",
      assignable: channel.members.flatMap((m) =>
        m.kind === "member" && reachable.has(m.id)
          ? [{ id: m.id, ...shownName(m) }]
          : []
      ),
    },
    // Away from the newest, only the message opened and its replies are
    // read: the ones in between were not on screen.
    read: !channel.joined
      ? null
      : !older
        ? { seq: lastSeq }
        : opened
          ? {
              seq: lastSeq,
              threadRootId: opened.thread_root_id ?? opened.id,
            }
          : null,
  }
  return { channel, main, admin, picks, canRename, shown }
}
