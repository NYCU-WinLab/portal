import Link from "next/link"

import { EmptyState } from "@/components/empty-state"
import { PageHeader } from "@/components/page-header"
import { PortalShell } from "@/components/portal-shell"
import { Badge } from "@/components/ui/badge"
import { listMembers } from "@/lib/actions/admins"
import { runAction } from "@/lib/actions/define"
import { listMyInbox } from "@/lib/actions/inbox"
import { requireActor } from "@/lib/auth/session"
import { type TaskStatus, taskStatusLabel } from "@/lib/inbox-labels"

import { NewMessage } from "../../inbox/forms"
import { when } from "../../inbox/when"
import { ChatLive } from "../live"
import { chatNav, chatPage } from "../nav"

export const dynamic = "force-dynamic"

const statusBadge: Record<
  TaskStatus,
  "default" | "muted" | "warning" | "success" | "outline"
> = {
  open: "outline",
  doing: "default",
  blocked: "warning",
  done: "success",
  cancelled: "muted",
}

export default async function TasksPage() {
  const actor = await requireActor("/chat/tasks")
  const [{ threads }, members] = await Promise.all([
    runAction(listMyInbox, actor, { kind: "task", limit: 100 }),
    runAction(listMembers, actor, {}),
  ])
  const others = members.filter((m) => m.id !== actor.userId)

  return (
    <PortalShell page={chatPage} nav={chatNav}>
      <ChatLive />
      <div className="flex flex-col gap-12">
        <PageHeader
          title="工作"
          actions={<NewMessage members={others} taskOnly />}
        />
        {threads.length === 0 ? (
          <EmptyState noun="工作" />
        ) : (
          <ul className="flex stagger-rise flex-col">
            {threads.map((t) => (
              <li key={t.id} className="border-b border-border">
                <Link
                  href={`/chat/${t.channel_id}?thread=${t.id}`}
                  prefetch
                  className="flex min-h-14 items-center gap-4 py-2 hover:bg-muted/50"
                >
                  <span
                    aria-label={t.unread ? "未讀" : undefined}
                    className={
                      t.unread
                        ? "size-2 shrink-0 rounded-full bg-primary"
                        : "size-2 shrink-0"
                    }
                  />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span
                      className={t.unread ? "truncate font-medium" : "truncate"}
                    >
                      {t.subject}
                    </span>
                    <span className="truncate text-muted-foreground">
                      {t.from?.name ?? "已離開的成員"}
                      {t.task?.due_on && `，期限 ${t.task.due_on}`}
                    </span>
                  </span>
                  {t.task && (
                    <Badge variant={statusBadge[t.task.status]}>
                      {taskStatusLabel[t.task.status]}
                    </Badge>
                  )}
                  <span className="w-12 shrink-0 text-right text-muted-foreground tabular-nums">
                    {t.last && when(t.last.at)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </PortalShell>
  )
}
