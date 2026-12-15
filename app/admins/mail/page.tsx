import Link from "next/link"

import { EmptyState } from "@/components/empty-state"
import { PageHeader } from "@/components/page-header"
import { PortalShell } from "@/components/portal-shell"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { requireAdminPage } from "@/lib/actions/authz"
import { errorMessage, Refusal, runAction } from "@/lib/actions/define"
import { listMailOutbox, type OutboxMail } from "@/lib/actions/mail-outbox"
import { requireActor } from "@/lib/auth/session"
import { upcomingRetry } from "@/lib/mail-outbox"
import { cn } from "@/lib/utils"
import { z } from "zod"

import { adminsNav, adminsPage } from "../nav"

export const dynamic = "force-dynamic"

const filters = [
  { status: undefined, label: "全部" },
  { status: "queued", label: "寄信中" },
  { status: "sent", label: "已寄出" },
  { status: "failed", label: "寄信失敗" },
] as const

const dateTime = new Intl.DateTimeFormat("zh-TW", {
  timeZone: "Asia/Taipei",
  month: "numeric",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
})
const clock = new Intl.DateTimeFormat("zh-TW", {
  timeZone: "Asia/Taipei",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
})

// A retry time only while it is ahead of the server's clock; a mail held
// past it (the sender paused) is waiting to go out.
function statusLabel(mail: OutboxMail, now: Date) {
  if (mail.status === "sent") return "已寄出"
  if (mail.status === "failed") return "寄信失敗"
  const retry = upcomingRetry(mail, now)
  if (retry) return `下次重試 ${clock.format(retry)}`
  return mail.attempts > 0 ? "等待寄信" : "寄信中"
}

export default async function MailOutboxPage({
  searchParams,
}: PageProps<"/admins/mail">) {
  const actor = await requireActor("/admins/mail")
  await requireAdminPage(actor, "portal")
  const params = await searchParams
  const status =
    typeof params.status === "string" &&
    filters.some((filter) => filter.status === params.status)
      ? (params.status as "queued" | "sent" | "failed")
      : undefined
  // The GET form sends an empty recipient when the box is left blank. A
  // filled one goes to the action as typed, so a wrong address gets the
  // same answer here as over MCP instead of listing everything.
  const recipient =
    typeof params.recipient === "string" && params.recipient.trim()
      ? params.recipient.trim()
      : undefined
  const listed = await runAction(listMailOutbox, actor, {
    status,
    recipient,
    limit: 50,
  }).catch((error: unknown) => {
    if (error instanceof z.ZodError || error instanceof Refusal)
      return { problem: errorMessage(error) }
    throw error
  })
  const mails = "mails" in listed ? listed.mails : []
  const now = new Date()
  const link = (next: { status?: string }) => {
    const query = new URLSearchParams(
      Object.entries({ ...next, recipient }).filter(([, value]) => value) as [
        string,
        string,
      ][]
    ).toString()
    return query ? `/admins/mail?${query}` : "/admins/mail"
  }

  return (
    <PortalShell page={adminsPage} nav={adminsNav}>
      <div className="flex flex-col gap-8">
        <PageHeader title="寄信紀錄" />
        <div className="flex flex-wrap items-center justify-between gap-4">
          <nav className="flex gap-4">
            {filters.map((filter) => (
              <Link
                key={filter.label}
                href={link({ status: filter.status })}
                aria-current={filter.status === status ? "page" : undefined}
                className={cn(
                  "transition-colors duration-state hover:text-foreground",
                  filter.status === status
                    ? "font-medium text-foreground"
                    : "text-muted-foreground"
                )}
              >
                {filter.label}
              </Link>
            ))}
          </nav>
          <form className="flex items-center gap-2">
            {status && <input type="hidden" name="status" value={status} />}
            <Input
              type="email"
              name="recipient"
              defaultValue={recipient}
              placeholder="收件人 email"
              aria-label="收件人 email"
              className="md:w-64"
            />
            <Button type="submit" variant="outline">
              搜尋
            </Button>
            {recipient && (
              <Link
                href={link({ status }).replace(/[?&]recipient=[^&]*/, "")}
                className="text-muted-foreground transition-colors duration-state hover:text-foreground"
              >
                清除
              </Link>
            )}
          </form>
        </div>
        {"problem" in listed ? (
          <p className="text-destructive">{listed.problem}</p>
        ) : mails.length === 0 ? (
          <EmptyState noun="寄信紀錄" query={recipient} />
        ) : (
          <ul className="flex flex-col">
            {mails.map((mail) => (
              <li
                key={mail.id}
                className="flex flex-col gap-1 border-b border-border py-3"
              >
                <div className="flex items-baseline gap-3">
                  <span
                    className={cn(
                      "shrink-0 font-medium",
                      mail.status === "failed" && "text-destructive"
                    )}
                  >
                    {statusLabel(mail, now)}
                  </span>
                  <span className="shrink-0 text-muted-foreground">
                    {mail.kind}
                  </span>
                  <span className="min-w-0 flex-1 truncate">
                    {mail.subject}
                  </span>
                </div>
                <div className="text-muted-foreground">
                  {mail.to.join("、")}
                  {mail.bccCount > 0 && `，bcc ${mail.bccCount} 人`}
                </div>
                <div className="text-muted-foreground tabular-nums">
                  建立 {dateTime.format(mail.createdAt)}
                  {mail.sentAt && `，寄出 ${dateTime.format(mail.sentAt)}`}
                  {mail.attempts > 0 && `，嘗試 ${mail.attempts} 次`}
                </div>
                {mail.lastError && (
                  <div
                    className={cn(
                      "break-words",
                      mail.status === "failed"
                        ? "text-destructive"
                        : "text-muted-foreground"
                    )}
                  >
                    {mail.lastError}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </PortalShell>
  )
}
