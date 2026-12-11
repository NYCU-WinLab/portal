"use client"

import { useRouter } from "next/navigation"
import * as React from "react"

import { FormDialog, FormField } from "@/components/form-dialog"
import { type Member, MemberCombobox } from "@/components/member-combobox"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { report } from "@/lib/report"

import { archive, markRead, markUnread, reply, send } from "./actions"

const text = (data: FormData, key: string) => String(data.get(key) ?? "")

export function NewMessage({ members }: { members: Member[] }) {
  const router = useRouter()
  const [to, setTo] = React.useState<string[]>([])

  async function submit(data: FormData) {
    const pending = send({
      to,
      subject: text(data, "subject"),
      body: text(data, "body"),
    })
    await report(pending, "已寄出")
    const { result } = await pending
    setTo([])
    if (result) router.push(`/inbox/${result.thread_id}`)
  }

  return (
    <FormDialog
      trigger={<Button>寫訊息</Button>}
      size="wide"
      title="寫訊息"
      submitLabel="寄出"
      onSubmit={submit}
    >
      <FormField label="收件人" required>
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
