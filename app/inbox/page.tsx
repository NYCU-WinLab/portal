import Link from "next/link"

import { EmptyState } from "@/components/empty-state"
import {
  Focus,
  FocusHighlight,
  FocusLabel,
  FocusTitle,
} from "@/components/focus"
import { PageHeader } from "@/components/page-header"
import { PortalShell } from "@/components/portal-shell"
import { listMembers } from "@/lib/actions/admins"
import { runAction } from "@/lib/actions/define"
import { listMyInbox } from "@/lib/actions/inbox"
import { getInboxSettings } from "@/lib/actions/inbox-safety"
import { requireActor } from "@/lib/auth/session"
import { Badge } from "@/components/ui/badge"
import { type TaskStatus, taskStatusLabel } from "@/lib/inbox-labels"

import { NewMessage } from "./forms"
import { type HeldSend, HeldSends } from "./held-sends"
import { inboxPage } from "./nav"
import { when } from "./when"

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

const heldLabel = {
  send_message: "寄訊息",
  reply_inbox: "回覆",
  create_task: "派工作",
  update_task: "更新工作",
  send_chat_message: "聊天訊息",
} as const

export default async function InboxPage({
  searchParams,
}: {
  searchParams: Promise<{ archived?: string }>
}) {
  const archived = (await searchParams).archived === "1"
  const actor = await requireActor("/inbox")
  const [{ threads, announcements }, members, settings] = await Promise.all([
    runAction(listMyInbox, actor, { archived, limit: 100 }),
    runAction(listMembers, actor, {}),
    runAction(getInboxSettings, actor, {}),
  ])
  const held: HeldSend[] = settings.held.map((h) => ({
    id: h.id,
    label: heldLabel[h.action],
    summary: String(h.input.subject ?? h.input.body ?? h.input.status ?? ""),
    client: h.client,
  }))
  const unread = threads.filter((t) => t.unread).length
  const others = members.filter((m) => m.id !== actor.userId)

  return (
    <PortalShell page={inboxPage}>
      <div className="flex flex-col gap-12">
        <PageHeader
          title={archived ? "封存" : "收件匣"}
          actions={<NewMessage members={others} />}
        />
        {!archived && held.length > 0 && (
          <section className="flex flex-col gap-2">
            <h2 className="font-medium">待放行</h2>
            <HeldSends sends={held} />
          </section>
        )}
        {announcements.length > 0 && (
          <section className="flex flex-col gap-2">
            <h2 className="font-medium">公告</h2>
            <ul className="flex flex-col">
              {announcements.map((a) => (
                <li key={a.id} className="border-b border-border">
                  <Link
                    href={`/inbox/announcements/${a.id}`}
                    prefetch
                    className="flex min-h-14 items-center gap-4 py-2 hover:bg-muted/50"
                  >
                    <span
                      aria-label="未讀"
                      className="size-2 shrink-0 rounded-full bg-primary"
                    />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate font-medium">{a.title}</span>
                      <span className="truncate text-muted-foreground">
                        {a.author ?? "已離開的成員"}：{a.snippet}
                      </span>
                    </span>
                    <span className="shrink-0 text-muted-foreground tabular-nums">
                      {when(new Date(a.at))}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}
        {!archived && threads.length > 0 && (
          <Focus>
            <FocusLabel>未讀</FocusLabel>
            <FocusTitle>
              <FocusHighlight>{unread}</FocusHighlight> 則
            </FocusTitle>
          </Focus>
        )}
        {threads.length === 0 ? (
          <EmptyState noun={archived ? "封存的訊息" : "訊息"} />
        ) : (
          <ul className="flex stagger-rise flex-col">
            {threads.map((t) => (
              <li key={t.id} className="border-b border-border">
                <Link
                  href={`/inbox/${t.id}`}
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
                    {t.task && (
                      <span className="flex items-center gap-2 text-muted-foreground">
                        <Badge variant={statusBadge[t.task.status]}>
                          {taskStatusLabel[t.task.status]}
                        </Badge>
                        {t.task.due_on && <span>期限 {t.task.due_on}</span>}
                      </span>
                    )}
                    <span className="truncate text-muted-foreground">
                      {t.last?.author?.name ?? "已離開的成員"}
                      {t.last?.origin === "agent" &&
                        `（${t.last.client ?? "agent"}）`}
                      ：{t.last?.snippet}
                    </span>
                  </span>
                  <span className="shrink-0 text-muted-foreground tabular-nums">
                    {t.last && when(t.last.at)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
        <div className="flex gap-6">
          <Link
            href={archived ? "/inbox" : "/inbox?archived=1"}
            prefetch
            className="-my-2 py-2 text-muted-foreground hover:text-foreground"
          >
            {archived ? "收件匣" : "封存"}
          </Link>
          <Link
            href="/inbox/settings"
            prefetch
            className="-my-2 py-2 text-muted-foreground hover:text-foreground"
          >
            設定
          </Link>
        </div>
      </div>
    </PortalShell>
  )
}
