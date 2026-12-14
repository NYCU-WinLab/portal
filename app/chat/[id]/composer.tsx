"use client"

import { PencilIcon, Trash2Icon } from "lucide-react"
import * as React from "react"
import { toast } from "sonner"

import { ConfirmDialog } from "@/components/confirm-dialog"
import { FormDialog, FormField } from "@/components/form-dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { report } from "@/lib/report"

import { edit, remove, send } from "../actions"

/** Writes in the channel, or in a thread. Enter sends, Shift+Enter breaks
 * the line. A top-level message may name a new thread. */
export function Composer({
  channelId,
  threadRootId,
  canTitle,
}: {
  channelId: string
  threadRootId?: string
  canTitle?: boolean
}) {
  const [body, setBody] = React.useState("")
  const [title, setTitle] = React.useState("")
  const [titled, setTitled] = React.useState(false)
  const [pending, start] = React.useTransition()

  function submit() {
    const text = body.trim()
    if (!text || pending) return
    start(async () => {
      const { error } = await send({
        channel_id: channelId,
        body: text,
        ...(threadRootId && { thread_root_id: threadRootId }),
        ...(titled && title.trim() && { thread_title: title.trim() }),
      })
      if (error) {
        toast.error(error)
        return
      }
      setBody("")
      setTitle("")
      setTitled(false)
    })
  }

  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault()
        submit()
      }}
    >
      {titled && (
        <Input
          aria-label="串的標題"
          placeholder="串的標題"
          value={title}
          maxLength={200}
          onChange={(event) => setTitle(event.target.value)}
        />
      )}
      <Textarea
        aria-label={threadRootId ? "回覆" : "訊息"}
        placeholder={threadRootId ? "回覆" : "訊息"}
        value={body}
        maxLength={5000}
        rows={2}
        onChange={(event) => setBody(event.target.value)}
        onKeyDown={(event) => {
          if (
            event.key === "Enter" &&
            !event.shiftKey &&
            !event.nativeEvent.isComposing
          ) {
            event.preventDefault()
            submit()
          }
        }}
      />
      <div className="flex items-center justify-end gap-3">
        {canTitle && !titled && (
          <Button type="button" variant="ghost" onClick={() => setTitled(true)}>
            加標題
          </Button>
        )}
        <Button type="submit" disabled={pending || !body.trim()}>
          {pending ? "送出中…" : "送出"}
        </Button>
      </div>
    </form>
  )
}

export function MessageActions({
  messageId,
  body,
}: {
  messageId: string
  body: string
}) {
  const [editing, setEditing] = React.useState(false)
  const [deleting, setDeleting] = React.useState(false)
  return (
    <span className="ml-auto flex gap-1">
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              variant="ghost"
              size="icon"
              aria-label="編輯"
              onClick={() => setEditing(true)}
            />
          }
        >
          <PencilIcon />
        </TooltipTrigger>
        <TooltipContent>編輯</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              variant="ghost"
              size="icon"
              aria-label="刪除"
              onClick={() => setDeleting(true)}
            />
          }
        >
          <Trash2Icon />
        </TooltipTrigger>
        <TooltipContent>刪除</TooltipContent>
      </Tooltip>
      <FormDialog
        open={editing}
        onOpenChange={setEditing}
        title="編輯訊息"
        submitLabel="儲存"
        onSubmit={(data) =>
          report(edit(messageId, String(data.get("body") ?? "")), "已儲存")
        }
      >
        <FormField label="內容" required>
          <Textarea name="body" defaultValue={body} maxLength={5000} required />
        </FormField>
      </FormDialog>
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title="刪除這則訊息？"
        confirmLabel="刪除"
        variant="destructive"
        onConfirm={() => report(remove(messageId), "已刪除")}
      />
    </span>
  )
}
