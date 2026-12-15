"use client"

import {
  ImageIcon,
  ListTodoIcon,
  MegaphoneIcon,
  PencilIcon,
  ReplyIcon,
  TagIcon,
  Trash2Icon,
} from "lucide-react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import * as React from "react"
import { toast } from "sonner"

import { Announcement } from "@/components/announcement"
import { Composer, type Mentionable } from "@/components/composer"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { FormDialog, FormField } from "@/components/form-dialog"
import { type Member, MemberCombobox } from "@/components/member-combobox"
import {
  DayDivider,
  Mention,
  Message,
  MessageList,
  NewDivider,
  ReplyQuote,
  SystemLine,
} from "@/components/message-list"
import { NameLine } from "@/components/name-line"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { report } from "@/lib/report"
import { avatarSrc } from "@/lib/avatar-src"
import { shownName } from "@/lib/chat/shown-name"

import { PostForm } from "../../bulletin/post-forms"
import { assign } from "../../inbox/actions"
import { MarkNoticeRead } from "../../inbox/forms"
import {
  announce,
  announcementReaders,
  changeAnnouncement,
  edit,
  remove,
  removeAnnouncement,
  send,
} from "../actions"
import {
  DropOverlay,
  MessageFiles,
  type SentFile,
  UploadTray,
  useDroppedFiles,
  useUploads,
} from "./files"
import { RenameDialog, type Renamed } from "./rename"
import { type MessageTask, TaskLine } from "./task-line"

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
  body: string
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
  /** Set on a lab announcement in the WinLab channel. */
  announcement?: {
    id: string
    unread: boolean
    readers: { read: number; members: number } | null
  } | null
  task?: MessageTask | null
}

const tz = "Asia/Taipei"
const day = (at: string) =>
  new Date(at).toLocaleDateString("zh-TW", { timeZone: tz })
const clock = (at: string) =>
  new Date(at).toLocaleTimeString("zh-TW", {
    timeZone: tz,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  })
/** The time today; with the date on any other day, and the year in another. */
const stamp = (at: string) => {
  const now = new Date().toISOString()
  if (day(at) === day(now)) return clock(at)
  const year = (d: string) =>
    new Date(d).toLocaleDateString("zh-TW", { timeZone: tz, year: "numeric" })
  return `${year(at) === year(now) ? day(at).replace(/^\d+\//, "") : day(at)} ${clock(at)}`
}
const dayLabel = (at: string) => {
  const d = new Date(at)
  if (day(at) === day(new Date().toISOString())) return "今天"
  if (day(at) === day(new Date(Date.now() - 864e5).toISOString())) return "昨天"
  return d.toLocaleDateString("zh-TW", {
    timeZone: tz,
    month: "numeric",
    day: "numeric",
    weekday: "short",
  })
}
/** How a message reads in a quote: its start, or what it is without text. */
const quoted = (text: string, deleted: boolean) =>
  deleted ? "訊息已刪除" : text || "圖片或檔案"

/** @account and @handle in a body, marked. The text keeps the handle, which
 * never changes; whoever is in the channel shows by their name here. */
function Body({
  text,
  called,
}: {
  text: string
  called: Record<string, string>
}) {
  const parts = text.split(/(@[\p{L}\p{N}_.-]+)/gu)
  return (
    <>
      {parts.map((p, i) => {
        if (!p.startsWith("@") || !(i % 2)) return p
        // A full stop or a dash after a handle belongs to the sentence.
        const handle = p.slice(1).replace(/[.-]+$/, "")
        const name = called[handle.toLowerCase()]
        return (
          <React.Fragment key={i}>
            <Mention>{name ? `@${name}` : p}</Mention>
            {name && p.slice(1 + handle.length)}
          </React.Fragment>
        )
      })}
    </>
  )
}

// The messages of a channel, replies among them, with the composer under
// them. The "new messages" line stays where the member's read mark was when the page opened.
export function Messages({
  channelId,
  items,
  me,
  readSeq,
  mentions,
  placeholder,
  canSend,
  highlight,
  older = false,
  announcer = false,
  assignable = [],
  called,
  renamable = [],
}: {
  channelId: string
  items: Item[]
  me: { id: string; username: string | null }
  readSeq: number
  mentions: Mentionable[]
  placeholder: string
  canSend: boolean
  /** The seq of a message to scroll to and light up once (a search hit). */
  highlight?: number
  /** These are not the newest messages: sending goes to the newest. */
  older?: boolean
  /** May post and change announcements here (WinLab, portal admins). */
  announcer?: boolean
  /** Who a task here can go to: the channel's members, without the reader. */
  assignable?: Member[]
  /** What each handle in the channel is called here, for @mentions. */
  called: Record<string, string>
  /** Ids the reader may rename here: whoever is in the channel now. */
  renamable?: string[]
}) {
  const router = useRouter()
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
  const [announcing, setAnnouncing] = React.useState(false)
  const [unreadBy, setUnreadBy] = React.useState<string[] | null>(null)
  const saveAnnouncement = { create: announce, update: changeAnnouncement }
  const showUnread = async (id: string) => {
    const { result, error } = await announcementReaders(id)
    if (error) toast.error(error)
    else setUnreadBy(result?.readers?.unread.map((p) => p.name) ?? [])
  }
  const [tasking, setTasking] = React.useState(false)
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
    if (!show(seq))
      router.push(`/chat/${channelId}?m=${seq}`, { scroll: false })
  }
  // A reply to a reply answers the message that one answers (send_chat_message),
  // so that is what the composer and the quote show.
  const [replying, setReplying] = React.useState<{
    id: string
    name: string
    text: string
  } | null>(null)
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
            text: quoted(m.thread_title ?? m.body, m.deleted),
          }
    )
  const mine = (m: Item) => m.author?.kind === "member" && m.author.id === me.id

  // Files picked from the composer's + menu, pasted or dropped
  // upload at once and go with the next message.
  const uploads = useUploads(channelId)
  const dropping = useDroppedFiles(canSend, uploads.add)
  const picker = React.useRef<HTMLInputElement>(null)

  async function post(body: string) {
    const files = uploads.ids
    const { error } = await send({
      channel_id: channelId,
      body,
      ...(files.length && { attachment_ids: files }),
      ...(replying && { thread_root_id: replying.id }),
    })
    if (error) {
      toast.error(error)
      return false
    }
    if (files.length) uploads.clear()
    setReplying(null)
    if (older) router.push(`/chat/${channelId}`, { scroll: false })
    return true
  }

  return (
    <>
      <MessageList>
        {items.length === 0 && (
          <p className="py-8 text-center text-muted-foreground">還沒有訊息</p>
        )}
        {items.map((m, i) => {
          const prev = items[i - 1]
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
                title={notice ? undefined : (m.thread_title ?? undefined)}
                mentioned={
                  !!me.username &&
                  !mine(m) &&
                  m.body.toLowerCase().includes(`@${me.username.toLowerCase()}`)
                }
                edited={!!m.edited_at}
                deleted={m.deleted}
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
                        {
                          label: "編輯",
                          icon: <PencilIcon />,
                          onSelect: () => setEditing(m),
                        },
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
                    onReaders={() => void showUnread(notice.id)}
                  >
                    <Body text={m.body} called={called} />
                    {notice.unread && <MarkNoticeRead id={notice.id} />}
                  </Announcement>
                ) : (
                  m.body && <Body text={m.body} called={called} />
                )}
                {!!m.attachments?.length && (
                  <MessageFiles files={m.attachments} own={own} />
                )}
                {m.task && !m.deleted && (
                  <TaskLine
                    threadId={m.id}
                    task={m.task}
                    canChange={
                      mine(m) || m.task.assignees.some((a) => a.id === me.id)
                    }
                  />
                )}
              </Message>
            </React.Fragment>
          )
        })}
      </MessageList>
      {older && (
        <Button
          variant="outline"
          className="mb-2 self-center"
          render={<Link href={`/chat/${channelId}`} scroll={false} />}
          nativeButton={false}
        >
          看最新訊息
        </Button>
      )}
      {canSend && (
        <Composer
          placeholder={placeholder}
          mentions={mentions}
          onSend={post}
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
              label: "圖片與檔案",
              icon: <ImageIcon />,
              onSelect: () => picker.current?.click(),
            },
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
      <Dialog
        open={unreadBy !== null}
        onOpenChange={(open) => !open && setUnreadBy(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>還沒讀的人</DialogTitle>
          </DialogHeader>
          <p className="wrap-anywhere">
            {unreadBy?.length ? unreadBy.join("、") : "大家都讀了"}
          </p>
        </DialogContent>
      </Dialog>
      <RenameDialog
        channelId={channelId}
        who={renaming}
        onClose={() => setRenaming(null)}
      />
      <NewTask
        open={tasking}
        onOpenChange={setTasking}
        channelId={channelId}
        members={assignable}
        onDone={() => router.refresh()}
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
            defaultValue={editing?.body}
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
  onDone,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  channelId: string
  members: Member[]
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
      title="新增工單"
      submitLabel="送出"
      onSubmit={async (data) => {
        if (!to.length) throw new Error("請選負責人")
        const due = String(data.get("due_on") ?? "")
        await report(
          assign({
            to,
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
      <FormField label="負責人" required>
        <MemberCombobox
          multiple
          members={members}
          value={to}
          onValueChange={setTo}
          placeholder="選擇負責人"
        />
      </FormField>
      <FormField label="主旨" required>
        <Input name="subject" required maxLength={200} autoComplete="off" />
      </FormField>
      <FormField label="內容" required>
        <Textarea name="body" required maxLength={5000} />
      </FormField>
      <FormField label="期限">
        <Input name="due_on" type="date" />
      </FormField>
    </FormDialog>
  )
}
