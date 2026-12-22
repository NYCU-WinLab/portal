"use client"

import {
  ChartBarIcon,
  CircleStopIcon,
  CloudIcon,
  ImageIcon,
  ImageOffIcon,
  ImagesIcon,
  ListTodoIcon,
  MegaphoneIcon,
  PencilIcon,
  ReplyIcon,
  TagIcon,
  Trash2Icon,
} from "lucide-react"
import Link from "next/link"
import * as React from "react"
import { toast } from "sonner"

import { Announcement } from "@/components/announcement"
import { useChatPlace } from "@/components/chat-place"
import { Composer, type Mentionable } from "@/components/composer"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { DatePicker } from "@/components/date-picker"
import { FormDialog, FormField } from "@/components/form-dialog"
import { type Member, MemberCombobox } from "@/components/member-combobox"
import {
  DayDivider,
  Message,
  MessageList,
  NewDivider,
  ReplyQuote,
  SystemLine,
} from "@/components/message-list"
import { NameLine } from "@/components/name-line"
import { ObjectCard } from "@/components/object-card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import type { ShownCall } from "@/lib/actions/call-cards"
import type { ShownPoll } from "@/lib/actions/message-polls"
import { report } from "@/lib/report"
import { avatarSrc } from "@/lib/avatar-src"
import { type Ref, refKey, refsLabel, type ShownCard } from "@/lib/chat/refs"
import { sendMessage } from "@/lib/chat/send"
import { shownName } from "@/lib/chat/shown-name"
import { markdownText } from "@/lib/markdown-text"
import { keepChannel, wait } from "@/lib/offline"

import { PostForm } from "../../bulletin/post-forms"
import { assign } from "../../inbox/actions"
import { MarkNoticeRead } from "../../inbox/forms"
import {
  announce,
  changeAnnouncement,
  edit,
  endPoll,
  react,
  remove,
  removeAnnouncement,
  vote,
} from "../actions"
import { AlbumPicker } from "./album-picker"
import { CallCard } from "./calls"
import { reacted, type ShownReaction, shownReactions } from "./reactions"
import { CloudPicker } from "./cloud-picker"
import {
  DropOverlay,
  MAX_BYTES,
  MessageFiles,
  RemovePictures,
  type SentFile,
  UploadTray,
  useDroppedFiles,
  useUploads,
} from "./files"
import { MessageMaps } from "./maps"
import { type Me, MessagePoll, NewPoll, usePollClosing, voted } from "./poll"
import { RenameDialog, type Renamed } from "./rename"
import { type MessageTask, TaskLine } from "./task-line"
import { Body, clock, day, dayLabel, stamp } from "./text"
import { WaitingMessages } from "./waiting"

export type Item = {
  id: string
  seq: number
  thread_title: string | null
  author: {
    kind: "member" | "agent"
    id: string
    name: string
    display_name: string
    nickname: string | null
    owner: string | null
    avatar: string | null
  } | null
  /** A line nobody said, such as a changed name. */
  system?: "nickname" | null
  origin: "human" | "agent"
  client: string | null
  /** Its text, without the links its cards stand for. */
  body: string
  /** The reader's own text as they wrote it, when that differs. */
  written?: string
  /** The portal objects it points at, drawn as cards (issue 662). */
  refs: Ref[]
  deleted: boolean
  at: string
  edited_at: string | null
  attachments?: SentFile[]
  /** On a reply: the message it answers. */
  reply_to?: {
    id: string
    seq: number
    author: string | null
    author_note: string | null
    text: string
    deleted: boolean
  } | null
  /** Set on a call's card (issue 526). */
  call?: ShownCall | null
  /** Set on a poll, whose question is the body (issue 692). */
  poll?: ShownPoll | null
  /** Set on a lab announcement in the WinLab channel. */
  announcement?: {
    id: string
    unread: boolean
    readers: { read: number; members: number } | null
  } | null
  task?: MessageTask | null
  reactions?: ShownReaction[]
}

/** How a message reads in a quote: its start, or what it is without text. */
const quoted = (text: string, deleted: boolean) =>
  deleted ? "訊息已刪除" : markdownText(text) || "圖片或檔案"

// The messages of a channel, replies among them, with the composer under
// them. The "new messages" line stays where the member's read mark was when the page opened.
export function Messages({
  channelId,
  items,
  cards,
  me,
  readSeq,
  mentions,
  placeholder,
  canSend,
  cloud,
  highlight,
  older = false,
  announcer = false,
  filtered = false,
  assignable = [],
  called,
  renamable = [],
  keep,
  dm = false,
}: {
  channelId: string
  items: Item[]
  /** Every card of these messages as the reader may see it, by refKey. */
  cards: Record<string, ShownCard>
  me: Me
  readSeq: number
  mentions: Mentionable[]
  placeholder: string
  canSend: boolean
  /** The lab's own cloud is on, so files can come from it. */
  cloud: boolean
  /** The seq of a message to scroll to and light up once (a search hit). */
  highlight?: number
  /** These are not the newest messages: sending goes to the newest. */
  older?: boolean
  /** May post and change announcements here (WinLab, portal admins). */
  announcer?: boolean
  /** Only the announcements are listed (?f=announcements). */
  filtered?: boolean
  /** Who a task here can go to: the channel's members, without the reader. */
  assignable?: Member[]
  /** What each handle in the channel is called here, for @mentions. */
  called: Record<string, string>
  /** Ids the reader may rename here: whoever is in the channel now. */
  renamable?: string[]
  /** The channel's name when these are its newest messages, which the
   * device keeps for reading without a network. */
  keep?: string
  /** A conversation of two: a task here needs no choice of assignee. */
  dm?: boolean
}) {
  const place = useChatPlace()
  const [firstRead] = React.useState(readSeq)
  // Seeing an announcement marks it read and the page refreshes live; keep
  // the unread look until the member leaves, like the new-messages line.
  const [keptUnread, setKeptUnread] = React.useState<string[]>([])
  const freshUnread = items
    .filter((m) => m.announcement?.unread && !keptUnread.includes(m.id))
    .map((m) => m.id)
  if (freshUnread.length) setKeptUnread([...keptUnread, ...freshUnread])
  const [editing, setEditing] = React.useState<Item | null>(null)
  const [deleting, setDeleting] = React.useState<Item | null>(null)
  const [unpicturing, setUnpicturing] = React.useState<string | null>(null)
  const [announcing, setAnnouncing] = React.useState(false)
  const saveAnnouncement = { create: announce, update: changeAnnouncement }
  // Who read it opens beside the messages, like the members.
  const showReaders = (id: string) =>
    place.go(
      `/chat/${channelId}?readers=${id}${filtered ? "&f=announcements" : ""}`
    )
  const [tasking, setTasking] = React.useState(false)
  const [polling, setPolling] = React.useState(false)
  const [ending, setEnding] = React.useState<string | null>(null)
  usePollClosing(
    items.flatMap((m) => (m.poll ? [m.poll] : [])),
    place.refresh
  )
  const [renaming, setRenaming] = React.useState<Renamed | null>(null)
  const firstNew = items.find(
    (m) => m.seq > firstRead && !m.system && m.author?.id !== me.id
  )?.id
  // After the list has opened at the bottom or the new line, the hit is
  // brought to the middle and lit for a moment.
  const [lit, setLit] = React.useState<number>()
  const show = React.useCallback((seq: number) => {
    const mark = document.getElementById(`m${seq}`)
    if (!mark) return false
    ;(mark.nextElementSibling ?? mark).scrollIntoView({ block: "center" })
    setLit(seq)
    return true
  }, [])
  React.useEffect(() => {
    if (highlight === undefined) return
    const frame = requestAnimationFrame(() => show(highlight))
    return () => cancelAnimationFrame(frame)
  }, [highlight, show])
  React.useEffect(() => {
    if (lit === undefined) return
    const off = setTimeout(() => setLit(undefined), 2500)
    return () => clearTimeout(off)
  }, [lit])
  // A quote goes to its message: in place when it is on the page, else the
  // page around it.
  const goTo = (seq: number) => {
    if (!show(seq)) place.go(`/chat/${channelId}?m=${seq}`)
  }
  // A reply to a reply answers the message that one answers (send_chat_message),
  // so that is what the composer and the quote show.
  // Kept in this tab with the unsent text, so a reload (a new build) brings
  // back what the half-written message answers, not only its words.
  const draft = [me.id, channelId].join(":")
  const [replying, setReplying] = useKeptReply(`chat-reply:${draft}`)
  const reply = (m: Item) =>
    setReplying(
      m.reply_to
        ? {
            id: m.reply_to.id,
            name: m.reply_to.author ?? "已離開的成員",
            text: quoted(m.reply_to.text, m.reply_to.deleted),
          }
        : {
            id: m.id,
            name: m.author?.display_name || "已離開的成員",
            text: quoted(
              m.thread_title ?? (m.body || refsLabel(m.refs)),
              m.deleted
            ),
          }
    )
  const mine = (m: Item) => m.author?.kind === "member" && m.author.id === me.id

  // Files picked from the composer's + menu, pasted or dropped
  // upload at once and go with the next message.
  const uploads = useUploads(channelId, `${me.id}:${channelId}`)
  const dropping = useDroppedFiles(canSend && place.page, uploads.add)
  const picker = React.useRef<HTMLInputElement>(null)
  const [picking, setPicking] = React.useState(false)
  const [fromAlbum, setFromAlbum] = React.useState(false)

  // Sending the same content again after a failure is the same message: the
  // portal may have posted it although its answer never came back.
  const unsent = React.useRef({ content: "", ref: "" })

  /** With refs it sends only those cards: what is typed or uploaded stays. */
  async function post(body: string, refs: Ref[] = []) {
    const files = refs.length ? [] : uploads.ids
    const message = {
      channel_id: channelId,
      body,
      ...(refs.length && { refs }),
      ...(files.length && { attachment_ids: files }),
      ...(replying && { thread_root_id: replying.id }),
    }
    const content = JSON.stringify(message)
    if (unsent.current.content !== content)
      unsent.current = { content, ref: crypto.randomUUID() }
    const { ref } = unsent.current
    const answer = await sendMessage({ ...message, client_ref: ref })
    let error = answer.error
    // No network: text waits on this device and goes out once there is one
    // (components/offline-sync.tsx). Files and cards cannot wait.
    if (answer.unsent === "offline" && !files.length && !refs.length)
      error = await wait(me.id, {
        ref,
        channelId,
        body,
        at: new Date().toISOString(),
        ...(replying && { thread: replying.id }),
      }).then(
        () => undefined,
        () => error
      )
    if (error) {
      toast.error(error, { id: "chat-send" })
      return false
    }
    unsent.current = { content: "", ref: "" }
    toast.dismiss("chat-send")
    if (files.length) uploads.clear()
    setReplying(null)
    if (older) place.go(`/chat/${channelId}`)
    else if (!answer.unsent) place.refresh()
    return true
  }

  // A reaction or a vote shows at once; the page that comes back with the
  // answer, or without it when it was refused, takes its place.
  const [shown, showNow] = React.useOptimistic(
    items,
    (now, next: { id: string; as: (m: Item) => Item }) =>
      now.map((m) => (m.id === next.id ? next.as(m) : m))
  )
  const onReact = (id: string) => (emoji: string, on: boolean) =>
    React.startTransition(async () => {
      showNow({
        id,
        as: (m) => ({
          ...m,
          reactions: reacted(m.reactions, emoji, on, me.id),
        }),
      })
      const { error } = await react(id, emoji, on).catch(() => ({
        error: "沒有送出",
      }))
      await place.settled()
      if (error) toast.error(error)
    })

  const onVote = (id: string) => (chosen: string[]) =>
    React.startTransition(async () => {
      showNow({
        id,
        as: (m) => ({ ...m, poll: m.poll && voted(m.poll, chosen, me) }),
      })
      const { error } = await vote(id, chosen).catch(() => ({
        error: "沒有送出",
      }))
      await place.settled()
      if (error) toast.error(error)
    })

  const { id: myId } = me
  React.useEffect(() => {
    if (!keep) return
    void keepChannel(myId, {
      id: channelId,
      title: keep,
      placeholder,
      canSend,
      messages: items
        .filter((m) => !m.deleted && (m.body || m.refs.length) && !m.system)
        .map((m) => ({
          id: m.id,
          author: {
            ...(m.author ? shownName(m.author) : { name: "已離開的成員" }),
            image:
              m.author?.kind === "member"
                ? avatarSrc(m.author.id, m.author.avatar)
                : null,
          },
          title: m.thread_title,
          body: m.body || refsLabel(m.refs),
          at: m.at,
        })),
    }).catch(() => {})
  }, [keep, myId, channelId, placeholder, canSend, items])

  return (
    <>
      <MessageList>
        {items.length === 0 && (
          <p className="py-8 text-center text-muted-foreground">還沒有訊息</p>
        )}
        {shown.map((m, i) => {
          const prev = shown[i - 1]
          const newDay = !prev || day(prev.at) !== day(m.at)
          const grouped =
            !!prev &&
            !prev.system &&
            !newDay &&
            m.id !== firstNew &&
            prev.author?.id === m.author?.id &&
            // What an agent sent for a member never joins their own words.
            prev.origin === m.origin &&
            prev.client === m.client &&
            !m.thread_title &&
            !m.announcement &&
            new Date(m.at).getTime() - new Date(prev.at).getTime() < 5 * 6e4
          if (m.system)
            return (
              <React.Fragment key={m.id}>
                {newDay && <DayDivider>{dayLabel(m.at)}</DayDivider>}
                <SystemLine>{m.body}</SystemLine>
              </React.Fragment>
            )
          const author = m.author
          const named = author
            ? shownName(author)
            : { name: "已離開的成員", original: null, agent: undefined }
          const notice = m.deleted ? null : m.announcement
          // An announcement is changed as one, by its author or an admin.
          const own = notice ? announcer : mine(m) && !m.deleted
          const hasPictures =
            !m.deleted && !!m.attachments?.some((f) => f.kind === "image")
          return (
            <React.Fragment key={m.id}>
              {newDay && <DayDivider>{dayLabel(m.at)}</DayDivider>}
              {m.id === firstNew && <NewDivider />}
              <span id={`m${m.seq}`} aria-hidden />
              <Message
                className={
                  lit === m.seq
                    ? "bg-primary/10 hover:bg-primary/10"
                    : undefined
                }
                author={{
                  ...named,
                  image: author
                    ? avatarSrc(author.id, author.avatar, author.kind)
                    : null,
                  via:
                    m.origin === "agent" && m.author?.kind !== "agent"
                      ? `${m.client?.split("/")[0] ?? "agent"} 代發`
                      : undefined,
                }}
                // In a run the time sits in the narrow gutter, under a dated one.
                time={grouped ? clock(m.at) : stamp(m.at)}
                dateTime={m.at}
                grouped={grouped}
                title={
                  notice || (m.task && !m.deleted)
                    ? undefined
                    : (m.thread_title ?? undefined)
                }
                mentioned={
                  !!me.username &&
                  !mine(m) &&
                  m.body.toLowerCase().includes(`@${me.username.toLowerCase()}`)
                }
                edited={!!m.edited_at}
                deleted={m.deleted}
                reactions={shownReactions(m.reactions, me.id)}
                onReact={canSend ? onReact(m.id) : undefined}
                actions={[
                  ...(canSend
                    ? [
                        {
                          label: "回覆",
                          icon: <ReplyIcon />,
                          swipe: true,
                          onSelect: () => reply(m),
                        },
                      ]
                    : []),
                  ...(author && renamable.includes(author.id)
                    ? [
                        {
                          label: "改名字",
                          icon: <TagIcon />,
                          menuOnly: true,
                          onSelect: () => setRenaming(author),
                        },
                      ]
                    : []),
                  ...(own
                    ? [
                        ...(!m.poll
                          ? [
                              {
                                label: "編輯",
                                icon: <PencilIcon />,
                                onSelect: () => setEditing(m),
                              },
                            ]
                          : m.poll.closed
                            ? []
                            : [
                                {
                                  label: "結束投票",
                                  icon: <CircleStopIcon />,
                                  onSelect: () => setEnding(m.id),
                                },
                              ]),
                        ...(hasPictures
                          ? [
                              {
                                label: "移除圖片",
                                icon: <ImageOffIcon />,
                                onSelect: () => setUnpicturing(m.id),
                                menuOnly: true,
                              },
                            ]
                          : []),
                        {
                          label: "刪除",
                          icon: <Trash2Icon />,
                          onSelect: () => setDeleting(m),
                          destructive: true,
                        },
                      ]
                    : []),
                ]}
                quote={
                  m.reply_to ? (
                    <ReplyQuote
                      name={
                        <NameLine
                          name={m.reply_to.author ?? "已離開的成員"}
                          original={m.reply_to.author_note}
                        />
                      }
                      onSelect={() => goTo(m.reply_to!.seq)}
                    >
                      {quoted(m.reply_to.text, m.reply_to.deleted)}
                    </ReplyQuote>
                  ) : undefined
                }
              >
                {notice ? (
                  <Announcement
                    title={m.thread_title}
                    unread={notice.unread || keptUnread.includes(m.id)}
                    readers={notice.readers ?? undefined}
                    onReaders={() => showReaders(notice.id)}
                  >
                    <Body text={m.body} called={called} />
                    {notice.unread && <MarkNoticeRead id={notice.id} />}
                  </Announcement>
                ) : m.task && !m.deleted ? (
                  <TaskLine
                    threadId={m.id}
                    task={m.task}
                    canChange={
                      mine(m) || m.task.assignees.some((a) => a.id === me.id)
                    }
                    title={
                      m.thread_title ??
                      quoted(m.body || refsLabel(m.refs), false)
                    }
                  >
                    {m.thread_title && m.body && (
                      <Body text={m.body} called={called} />
                    )}
                  </TaskLine>
                ) : m.poll && !m.deleted ? (
                  <MessagePoll
                    question={<Body text={m.body} called={called} inline />}
                    poll={m.poll}
                    onVote={canSend ? onVote(m.id) : undefined}
                    onVoters={() => place.go(`/chat/${channelId}?poll=${m.id}`)}
                  />
                ) : (
                  m.body && <Body text={m.body} called={called} />
                )}
                {!m.deleted && <MessageMaps text={m.body} />}
                {m.refs.map((ref) => (
                  <ObjectCard
                    key={refKey(ref)}
                    kind={ref.kind}
                    card={cards[refKey(ref)]}
                  />
                ))}
                {m.call && !m.deleted && (
                  <CallCard
                    call={m.call}
                    mine={m.call.started_by?.id === me.id}
                    canJoin={
                      canSend && !m.call.in_call.some((p) => p.id === me.id)
                    }
                  />
                )}
                {!!m.attachments?.length && (
                  <MessageFiles files={m.attachments} own={own} />
                )}
              </Message>
            </React.Fragment>
          )
        })}
        <WaitingMessages channelId={channelId} />
      </MessageList>
      <RemovePictures
        files={items.find((m) => m.id === unpicturing)?.attachments ?? null}
        onClose={() => setUnpicturing(null)}
      />
      {older && (
        <Button
          variant="outline"
          className="mb-2 self-center"
          render={
            <Link
              href={`/chat/${channelId}`}
              scroll={false}
              onNavigate={(event) => {
                if (place.page) return
                event.preventDefault()
                place.go(`/chat/${channelId}`)
              }}
            />
          }
          nativeButton={false}
        >
          看最新訊息
        </Button>
      )}
      {canSend && (
        <Composer
          key={draft}
          draft={draft}
          placeholder={placeholder}
          mentions={mentions}
          onSend={(body) => post(body)}
          replyTo={
            replying
              ? { ...replying, onCancel: () => setReplying(null) }
              : undefined
          }
          files={<UploadTray uploads={uploads} />}
          ready={uploads.ready}
          busy={uploads.busy}
          onFiles={uploads.add}
          menu={[
            ...(announcer
              ? [
                  {
                    label: "發公告",
                    icon: <MegaphoneIcon />,
                    onSelect: () => setAnnouncing(true),
                  },
                ]
              : []),
            ...(assignable.length > 0
              ? [
                  {
                    label: "新增工單",
                    icon: <ListTodoIcon />,
                    onSelect: () => setTasking(true),
                  },
                ]
              : []),
            {
              label: "發起投票",
              icon: <ChartBarIcon />,
              onSelect: () => setPolling(true),
            },
            {
              label: "圖片與檔案",
              icon: <ImageIcon />,
              onSelect: () => picker.current?.click(),
            },
            {
              label: "從相簿選",
              icon: <ImagesIcon />,
              onSelect: () => setFromAlbum(true),
            },
            ...(cloud
              ? [
                  {
                    label: "從雲端",
                    icon: <CloudIcon />,
                    onSelect: () => setPicking(true),
                  },
                ]
              : []),
          ]}
        />
      )}
      <input
        ref={picker}
        type="file"
        multiple
        hidden
        aria-label="圖片與檔案"
        onChange={(e) => {
          uploads.add(Array.from(e.target.files ?? []))
          e.target.value = ""
        }}
      />
      {picking && (
        <CloudPicker
          max={uploads.room}
          maxBytes={MAX_BYTES}
          onPick={uploads.addCloud}
          onClose={() => setPicking(false)}
        />
      )}
      {fromAlbum && (
        <AlbumPicker
          onSend={(photos) =>
            post(
              "",
              photos.map((id) => ({ kind: "photo", id }))
            )
          }
          onClose={() => setFromAlbum(false)}
        />
      )}
      <DropOverlay show={dropping} />
      {announcer && (
        <PostForm
          control={{ open: announcing, onOpenChange: setAnnouncing }}
          save={saveAnnouncement}
        />
      )}
      {editing?.announcement && (
        <PostForm
          post={{
            id: editing.announcement.id,
            title: editing.thread_title ?? "",
            content: editing.body,
          }}
          control={{
            open: true,
            onOpenChange: (open) => !open && setEditing(null),
          }}
          save={saveAnnouncement}
        />
      )}
      <RenameDialog
        channelId={channelId}
        who={renaming}
        onClose={() => setRenaming(null)}
      />
      <NewPoll
        open={polling}
        onOpenChange={setPolling}
        channelId={channelId}
        onDone={() =>
          older ? place.go(`/chat/${channelId}`) : place.refresh()
        }
      />
      <ConfirmDialog
        open={!!ending}
        onOpenChange={(open) => !open && setEnding(null)}
        title="結束這個投票？"
        confirmLabel="結束"
        onConfirm={() => report(endPoll(ending!), "已結束")}
      />
      <NewTask
        open={tasking}
        onOpenChange={setTasking}
        channelId={channelId}
        members={assignable}
        to={dm ? assignable[0]?.name : undefined}
        onDone={() => place.refresh()}
      />
      <FormDialog
        open={!!editing && !editing.announcement}
        onOpenChange={(open) => !open && setEditing(null)}
        title="編輯訊息"
        submitLabel="儲存"
        onSubmit={(data) =>
          report(edit(editing!.id, String(data.get("body") ?? "")), "已儲存")
        }
      >
        <FormField label="內容" required>
          <Textarea
            name="body"
            defaultValue={editing?.written ?? editing?.body}
            maxLength={5000}
            required
          />
        </FormField>
      </FormDialog>
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(open) => !open && setDeleting(null)}
        title="刪除這則訊息？"
        confirmLabel="刪除"
        variant="destructive"
        onConfirm={() =>
          report(
            deleting!.announcement
              ? removeAnnouncement(deleting!.announcement.id)
              : remove(deleting!.id),
            "已刪除"
          )
        }
      />
    </>
  )
}

// A task posted in this conversation: assignees from its members (several
// allowed), subject, body and due day. It shows on the timeline as a
// message with a status; follow-up goes in its replies.
function NewTask({
  open,
  onOpenChange,
  channelId,
  members,
  to: only,
  onDone,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  channelId: string
  members: Member[]
  /** In a dm: the name of the one it goes to, with nobody to choose. */
  to?: string
  onDone: () => void
}) {
  const [to, setTo] = React.useState<string[]>([])
  return (
    <FormDialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next)
        if (!next) setTo([])
      }}
      title={only ? `給 ${only} 的工單` : "新增工單"}
      submitLabel="送出"
      onSubmit={async (data) => {
        if (!only && !to.length) throw new Error("請選負責人")
        const due = String(data.get("due_on") ?? "")
        await report(
          assign({
            ...(!only && { to }),
            subject: String(data.get("subject") ?? "").trim(),
            body: String(data.get("body") ?? "").trim(),
            channel_id: channelId,
            ...(due && { due_on: due }),
          }),
          "已送出"
        )
        setTo([])
        onDone()
      }}
    >
      {!only && (
        <FormField label="負責人" required>
          <MemberCombobox
            multiple
            members={members}
            value={to}
            onValueChange={setTo}
            placeholder="選擇負責人"
          />
        </FormField>
      )}
      <FormField label="主旨" required>
        <Input name="subject" required maxLength={200} autoComplete="off" />
      </FormField>
      <FormField label="內容" required>
        <Textarea name="body" required maxLength={5000} />
      </FormField>
      <FormField label="期限">
        <DatePicker name="due_on" />
      </FormField>
    </FormDialog>
  )
}

type Reply = { id: string; name: string; text: string }

const neverChanges = () => () => {}

// Storage can be off or full: the reply then lives as long as the page.
function readKept(key: string) {
  try {
    return sessionStorage.getItem(key) ?? ""
  } catch {
    return ""
  }
}

function useKeptReply(key: string) {
  const kept = React.useSyncExternalStore(
    neverChanges,
    () => readKept(key),
    () => ""
  )
  // undefined: nothing chosen on this page yet, so the kept one shows.
  const [chosen, setChosen] = React.useState<Reply | null>()
  const restored = React.useMemo(() => {
    try {
      return kept ? (JSON.parse(kept) as Reply) : null
    } catch {
      return null
    }
  }, [kept])
  const set = (next: Reply | null) => {
    setChosen(next)
    try {
      if (next) sessionStorage.setItem(key, JSON.stringify(next))
      else sessionStorage.removeItem(key)
    } catch {}
  }
  return [chosen === undefined ? restored : chosen, set] as const
}
