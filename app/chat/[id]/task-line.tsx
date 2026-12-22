"use client"

import { CheckIcon, ChevronDownIcon } from "lucide-react"
import * as React from "react"

import { useChatPlace } from "@/components/chat-place"
import { Badge } from "@/components/ui/badge"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { DatePicker } from "@/components/date-picker"
import { FormDialog, FormField } from "@/components/form-dialog"
import { TaskCard } from "@/components/task-card"
import { avatarSrc } from "@/lib/avatar-src"
import {
  type TaskStatus,
  taskStatuses,
  taskStatusLabel,
} from "@/lib/inbox-labels"
import { report } from "@/lib/report"

import { changeTask } from "../../inbox/actions"

export type MessageTask = {
  status: string
  due_on: string | null
  assignees: { id: string; display_name: string; avatar: string | null }[]
}

const tone: Record<TaskStatus, "muted" | "default" | "warning" | "success"> = {
  open: "muted",
  doing: "default",
  blocked: "warning",
  done: "success",
  cancelled: "muted",
}

const dueLabel = (day: string) => {
  const [, m, d] = day.split("-")
  return `${Number(m)}/${Number(d)}`
}

const noSubscription = () => () => {}
// Today on the reader's clock, known only in the browser: the server renders
// no overdue color rather than a wrong one.
const today = () => {
  const now = new Date()
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

/** A task in its message, as a card: status, subject, what is asked, due day
 * and assignees. Whoever sent it or is assigned changes the status and the
 * day from the status; follow-up goes in the replies. */
export function TaskLine({
  threadId,
  task,
  canChange,
  title,
  children,
}: {
  threadId: string
  task: MessageTask
  canChange: boolean
  title: React.ReactNode
  children?: React.ReactNode
}) {
  const { refresh: reload } = useChatPlace()
  const [dating, setDating] = React.useState(false)
  const status = task.status as TaskStatus
  const finished = status === "done" || status === "cancelled"
  const day = React.useSyncExternalStore(noSubscription, today, () => null)
  const badge = (
    <Badge variant={tone[status] ?? "muted"}>
      {status === "done" && <CheckIcon aria-hidden />}
      {taskStatusLabel[status] ?? task.status}
      {canChange && <ChevronDownIcon />}
    </Badge>
  )
  const control = canChange ? (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`狀態：${taskStatusLabel[status] ?? task.status}`}
        className="rounded-full pointer-coarse:-m-2 pointer-coarse:p-2"
      >
        {badge}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        {taskStatuses.map((value) => (
          <DropdownMenuItem
            key={value}
            disabled={value === status}
            onClick={async () => {
              await report(
                changeTask({ thread_id: threadId, status: value }),
                "已更新"
              )
              reload()
            }}
          >
            {taskStatusLabel[value]}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => setDating(true)}>
          改期限
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  ) : (
    badge
  )
  return (
    <>
      <TaskCard
        title={title}
        status={control}
        finished={finished}
        due={task.due_on ? dueLabel(task.due_on) : undefined}
        overdue={!!task.due_on && !!day && task.due_on < day}
        assignees={task.assignees.map((a) => ({
          name: a.display_name,
          image: avatarSrc(a.id, a.avatar),
        }))}
      >
        {children}
      </TaskCard>
      <FormDialog
        open={dating}
        onOpenChange={setDating}
        title="改期限"
        submitLabel="儲存"
        onSubmit={async (data) => {
          await report(
            changeTask({
              thread_id: threadId,
              due_on: String(data.get("due_on") ?? "") || null,
            }),
            "已更新"
          )
          reload()
        }}
      >
        <FormField label="期限">
          <DatePicker name="due_on" defaultValue={task.due_on} />
        </FormField>
      </FormDialog>
    </>
  )
}
