"use client"

import {
  MessageSquareIcon,
  PaperclipIcon,
  PencilIcon,
  PlusIcon,
  SquarePenIcon,
  Trash2Icon,
} from "lucide-react"
import { useRouter } from "next/navigation"
import * as React from "react"
import { toast } from "sonner"

import { Composer, type Mentionable } from "@/components/composer"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { FormDialog, FormField } from "@/components/form-dialog"
import {
  DayDivider,
  Mention,
  Message,
  MessageList,
  MessageThread,
  NewDivider,
} from "@/components/message-list"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { report } from "@/lib/report"
import { avatarSrc } from "@/lib/avatar-src"

import { edit, remove, send } from "../actions"
import {
  DropOverlay,
  MessageFiles,
  type SentFile,
  UploadTray,
  useDroppedFiles,
  useUploads,
} from "./files"

export type Item = {
  id: string
  seq: number
  thread_title: string | null
  author: {
    kind: "member" | "agent"
    id: string
    name: string
    label: string
    avatar: string | null
  } | null
  origin: "human" | "agent"
  client: string | null
  body: string
  deleted: boolean
  at: string
  edited_at: string | null
  attachments?: SentFile[]
  replies?: { count: number; last_at: string | null } | null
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
/** The owner's name, from the parentheses that end an agent's label. */
const ownerOf = (label: string) => /\((.*) 的 agent\)$/.exec(label)?.[1] ?? ""

/** @account and @handle in a body, marked. */
function Body({ text }: { text: string }) {
  const parts = text.split(/(@[\p{L}\p{N}_.-]+)/gu)
  return (
    <>
      {parts.map((p, i) =>
        p.startsWith("@") && i % 2 ? <Mention key={i}>{p}</Mention> : p
      )}
    </>
  )
}

// The messages of a channel or a thread with the composer under them. The
// "new messages" line stays where the member's read mark was when the page opened.
export function Messages({
  channelId,
  items,
  me,
  readSeq,
  thread,
  mentions,
  placeholder,
  canSend,
}: {
  channelId: string
  items: Item[]
  me: { id: string; username: string | null }
  readSeq: number
  /** The root of the thread these are, or none for the main line. */
  thread?: string
  mentions: Mentionable[]
  placeholder: string
  canSend: boolean
}) {
  const router = useRouter()
  const [firstRead] = React.useState(readSeq)
  const [editing, setEditing] = React.useState<Item | null>(null)
  const [deleting, setDeleting] = React.useState<Item | null>(null)
  const firstNew = items.find(
    (m) => m.seq > firstRead && m.author?.id !== me.id
  )?.id
  const mine = (m: Item) => m.author?.kind === "member" && m.author.id === me.id
  const uploads = useUploads(channelId)
  const picker = React.useRef<HTMLInputElement>(null)
  const [newThread, setNewThread] = React.useState(false)
  // Only the main line takes dropped files, so an open reply pane beside it
  // never uploads them twice.
  const dropping = useDroppedFiles(canSend && !thread, uploads.add)

  async function post(body: string, title?: string) {
    const files = title ? [] : uploads.ids
    const { error } = await send({
      channel_id: channelId,
      body,
      ...(files.length && { attachment_ids: files }),
      ...(thread && { thread_root_id: thread }),
      ...(title && { thread_title: title }),
    })
    if (error) toast.error(error)
    else if (files.length) uploads.clear()
    return !error
  }

  const attach = (
    <Button
      variant="ghost"
      size="icon"
      aria-label="傳照片或檔案"
      className="size-10 rounded-control"
      onClick={() => picker.current?.click()}
    >
      <PaperclipIcon />
    </Button>
  )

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
            !newDay &&
            m.id !== firstNew &&
            prev.author?.id === m.author?.id &&
            !m.thread_title &&
            new Date(m.at).getTime() - new Date(prev.at).getTime() < 5 * 6e4
          const name = m.author?.name || "已離開的成員"
          const own = mine(m) && !m.deleted
          return (
            <React.Fragment key={m.id}>
              {newDay && <DayDivider>{dayLabel(m.at)}</DayDivider>}
              {m.id === firstNew && <NewDivider />}
              <Message
                author={{
                  name,
                  image:
                    m.author?.kind === "member"
                      ? avatarSrc(m.author.id, m.author.avatar)
                      : null,
                  agent:
                    m.author?.kind === "agent"
                      ? { owner: ownerOf(m.author.label) }
                      : undefined,
                  via:
                    m.origin === "agent" && m.author?.kind !== "agent"
                      ? (m.client ?? "agent")
                      : undefined,
                }}
                time={clock(m.at)}
                dateTime={m.at}
                grouped={grouped}
                title={m.thread_title ?? undefined}
                mentioned={
                  !!me.username &&
                  !mine(m) &&
                  m.body.toLowerCase().includes(`@${me.username.toLowerCase()}`)
                }
                edited={!!m.edited_at}
                deleted={m.deleted}
                actions={[
                  ...(thread
                    ? []
                    : [
                        {
                          label: "回覆",
                          icon: <MessageSquareIcon />,
                          swipe: true,
                          onSelect: () =>
                            router.push(`/chat/${channelId}?thread=${m.id}`, {
                              scroll: false,
                            }),
                        },
                      ]),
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
                thread={
                  !thread && m.replies ? (
                    <MessageThread
                      href={`/chat/${channelId}?thread=${m.id}`}
                      count={m.replies.count}
                      last={
                        m.replies.last_at ? clock(m.replies.last_at) : undefined
                      }
                    />
                  ) : undefined
                }
              >
                {m.body && <Body text={m.body} />}
                {!!m.attachments?.length && (
                  <MessageFiles files={m.attachments} own={own} />
                )}
              </Message>
            </React.Fragment>
          )
        })}
      </MessageList>
      {canSend && (
        <Composer
          placeholder={placeholder}
          mentions={mentions}
          onSend={(body) => post(body)}
          files={<UploadTray uploads={uploads} />}
          ready={uploads.ready}
          busy={uploads.busy}
          onFiles={uploads.add}
          before={
            thread ? (
              attach
            ) : (
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label="更多"
                      className="size-10 rounded-control"
                    />
                  }
                >
                  <PlusIcon />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" side="top">
                  <DropdownMenuItem onClick={() => picker.current?.click()}>
                    <PaperclipIcon />
                    照片或檔案
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => setNewThread(true)}>
                    <SquarePenIcon />
                    開新串
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )
          }
        />
      )}
      <input
        ref={picker}
        type="file"
        multiple
        hidden
        onChange={(event) => {
          uploads.add(Array.from(event.target.files ?? []))
          event.target.value = ""
        }}
      />
      <DropOverlay show={dropping} />
      {!thread && (
        <NewThread open={newThread} onOpenChange={setNewThread} onSend={post} />
      )}
      <FormDialog
        open={!!editing}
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
        onConfirm={() => report(remove(deleting!.id), "已刪除")}
      />
    </>
  )
}

/** From the composer's +: a message that starts a named thread. */
function NewThread({
  open,
  onOpenChange,
  onSend,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSend: (body: string, title: string) => Promise<boolean>
}) {
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="開新串"
      submitLabel="送出"
      onSubmit={async (data) => {
        const ok = await onSend(
          String(data.get("body") ?? "").trim(),
          String(data.get("title") ?? "").trim()
        )
        if (!ok) throw new Error("沒有送出")
      }}
    >
      <FormField label="標題" required>
        <Input name="title" required maxLength={200} autoComplete="off" />
      </FormField>
      <FormField label="內容" required>
        <Textarea name="body" required maxLength={5000} />
      </FormField>
    </FormDialog>
  )
}
