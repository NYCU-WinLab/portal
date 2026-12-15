"use client"

import { ChevronDownIcon } from "lucide-react"
import { useRouter } from "next/navigation"
import * as React from "react"

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Badge } from "@/components/ui/badge"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { FormDialog, FormField } from "@/components/form-dialog"
import { Input } from "@/components/ui/input"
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
  return `期限 ${Number(m)}/${Number(d)}`
}

/** A task under its message: status, due day and assignees. Whoever sent it
 * or is assigned changes the status and the day here; follow-up goes in the replies. */
export function TaskLine({
  threadId,
  task,
  canChange,
}: {
  threadId: string
  task: MessageTask
  canChange: boolean
}) {
  const router = useRouter()
  const [dating, setDating] = React.useState(false)
  const status = task.status as TaskStatus
  const badge = (
    <Badge variant={tone[status] ?? "muted"}>
      {taskStatusLabel[status] ?? task.status}
      {canChange && <ChevronDownIcon />}
    </Badge>
  )
  return (
    <div
      data-slot="task-line"
      className="flex flex-wrap items-center gap-x-3 gap-y-2 pt-2"
    >
      {canChange ? (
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
                  router.refresh()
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
      )}
      {task.due_on && (
        <span className="text-muted-foreground">{dueLabel(task.due_on)}</span>
      )}
      {task.assignees.length > 0 && (
        <span className="flex min-w-0 items-center gap-2">
          <span className="flex -space-x-1">
            {task.assignees.slice(0, 4).map((a) => (
              <Avatar key={a.id} aria-hidden className="size-6">
                {a.avatar && (
                  <AvatarImage src={avatarSrc(a.id, a.avatar) ?? undefined} />
                )}
                <AvatarFallback>{a.display_name.slice(0, 1)}</AvatarFallback>
              </Avatar>
            ))}
          </span>
          <span className="truncate text-muted-foreground">
            {task.assignees.map((a) => a.display_name).join("、")}
          </span>
        </span>
      )}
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
          router.refresh()
        }}
      >
        <FormField label="期限">
          <Input name="due_on" type="date" defaultValue={task.due_on ?? ""} />
        </FormField>
      </FormDialog>
    </div>
  )
}
