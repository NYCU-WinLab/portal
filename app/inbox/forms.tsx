"use client"

import { useRouter } from "next/navigation"
import { PlusIcon } from "lucide-react"
import * as React from "react"

import { FormDialog, FormField } from "@/components/form-dialog"
import { type Member, MemberCombobox } from "@/components/member-combobox"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { report } from "@/lib/report"

import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { type TaskStatus, taskStatusLabel } from "@/lib/inbox-labels"

import {
  archive,
  assign,
  changeTask,
  markNoticeRead,
  markRead,
  markUnread,
  reply,
  send,
} from "./actions"

const text = (data: FormData, key: string) => String(data.get(key) ?? "")

/** Writes a new thread, or with taskOnly assigns a task. */
export function NewMessage({
  members,
  taskOnly = false,
  icon = false,
}: {
  members: Member[]
  taskOnly?: boolean
  /** A + button, for the heading of a list. */
  icon?: boolean
}) {
  const router = useRouter()
  const [to, setTo] = React.useState<string[]>([])
  const [task, setTask] = React.useState(taskOnly)

  async function submit(data: FormData) {
    const fields = {
      to,
      subject: text(data, "subject"),
      body: text(data, "body"),
    }
    const due = text(data, "due_on")
    const pending = task
      ? assign({ ...fields, ...(due && { due_on: due }) })
      : send(fields)
    await report(pending, task ? "已派工作" : "已寄出")
    const { result } = await pending
    setTo([])
    setTask(taskOnly)
    if (result) router.push(`/inbox/${result.thread_id}`)
  }

  return (
    <FormDialog
      trigger={
        icon ? (
          <Button
            variant="ghost"
            size="icon"
            className="size-10"
            aria-label={taskOnly ? "派工作" : "寫訊息"}
          >
            <PlusIcon />
          </Button>
        ) : (
          <Button>{taskOnly ? "派工作" : "寫訊息"}</Button>
        )
      }
      size="wide"
      title={taskOnly ? "派工作" : "寫訊息"}
      submitLabel={task ? "派出" : "寄出"}
      onSubmit={submit}
    >
      {!taskOnly && (
        <div className="flex items-center justify-between gap-4">
          <Label htmlFor="inbox-task">派成工作</Label>
          <Switch id="inbox-task" checked={task} onCheckedChange={setTask} />
        </div>
      )}
      <FormField label={task ? "負責人" : "收件人"} required>
        <MemberCombobox
          multiple
          className="w-full"
          members={members}
          value={to}
          onValueChange={setTo}
        />
      </FormField>
      <FormField label="主旨" required>
        <Input name="subject" maxLength={200} />
      </FormField>
      <FormField label="內容" required>
        <Textarea name="body" rows={8} maxLength={5000} />
      </FormField>
      {task && (
        <FormField label="期限">
          <Input name="due_on" type="date" className="md:w-48" />
        </FormField>
      )}
    </FormDialog>
  )
}

export function ReplyForm({ threadId }: { threadId: string }) {
  const [body, setBody] = React.useState("")
  const [pending, setPending] = React.useState(false)

  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault()
        if (!body.trim()) return
        setPending(true)
        report(reply(threadId, body), "已回覆")
          .then(() => setBody(""))
          .catch(() => {})
          .finally(() => setPending(false))
      }}
    >
      <Textarea
        value={body}
        rows={4}
        maxLength={5000}
        aria-label="回覆"
        onChange={(event) => setBody(event.target.value)}
      />
      <Button type="submit" className="self-end" disabled={pending}>
        回覆
      </Button>
    </form>
  )
}

export function ThreadActions({
  threadId,
  archived,
}: {
  threadId: string
  archived: boolean
}) {
  const router = useRouter()
  return (
    <span className="flex gap-1">
      <Button
        variant="ghost"
        onClick={() =>
          report(markUnread(threadId), "已標成未讀")
            .then(() => router.push("/inbox"))
            .catch(() => {})
        }
      >
        標成未讀
      </Button>
      <Button
        variant="ghost"
        onClick={() =>
          report(archive(threadId, !archived), archived ? "已移回" : "已封存")
            .then(() => router.push("/inbox"))
            .catch(() => {})
        }
      >
        {archived ? "移回收件匣" : "封存"}
      </Button>
    </span>
  )
}

/** Marks the thread read once the member actually has it on screen, and
 * again when a new post arrives while they look. Rendering the page is not
 * reading it: a prefetch from the list renders it too. */
export function MarkRead({
  threadId,
  lastPost,
}: {
  threadId: string
  lastPost: string
}) {
  React.useEffect(() => {
    const read = () => {
      if (document.visibilityState !== "visible") return false
      void markRead(threadId)
      return true
    }
    if (read()) return
    const onVisible = () => {
      if (read()) document.removeEventListener("visibilitychange", onVisible)
    }
    document.addEventListener("visibilitychange", onVisible)
    return () => document.removeEventListener("visibilitychange", onVisible)
  }, [threadId, lastPost])
  return null
}

export function TaskControls({
  threadId,
  status,
  dueOn,
}: {
  threadId: string
  status: TaskStatus
  dueOn: string | null
}) {
  const statuses = Object.entries(taskStatusLabel).map(([value, label]) => ({
    value,
    label,
  }))
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Select
        value={status}
        items={statuses}
        onValueChange={(value) =>
          report(
            changeTask({ thread_id: threadId, status: value }),
            "已更新"
          ).catch(() => {})
        }
      >
        <SelectTrigger className="md:w-32" aria-label="狀態">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {statuses.map((s) => (
            <SelectItem key={s.value} value={s.value}>
              {s.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Input
        type="date"
        aria-label="期限"
        className="md:w-48"
        defaultValue={dueOn ?? ""}
        onBlur={(event) => {
          const value = event.target.value || null
          if (value === dueOn) return
          report(
            changeTask({ thread_id: threadId, due_on: value }),
            "已更新"
          ).catch(() => {})
        }}
      />
    </div>
  )
}

/** Put next to an announcement's text: marks it read once the member has the
 * text on screen, half of it or half a screen of it, in a visible page. */
export function MarkNoticeRead({ id }: { id: string }) {
  const mark = React.useRef<HTMLSpanElement>(null)
  React.useEffect(() => {
    const text = mark.current?.parentElement
    if (!text) return
    let seen = false
    const read = () => {
      if (!seen || document.visibilityState !== "visible") return
      stop()
      void markNoticeRead(id)
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries.at(-1)!
        seen =
          entry.intersectionRatio >= 0.5 ||
          entry.intersectionRect.height >= window.innerHeight / 2
        read()
      },
      { threshold: Array.from({ length: 21 }, (_, i) => i / 20) }
    )
    const stop = () => {
      observer.disconnect()
      document.removeEventListener("visibilitychange", read)
    }
    observer.observe(text)
    document.addEventListener("visibilitychange", read)
    return stop
  }, [id])
  return <span ref={mark} hidden />
}
