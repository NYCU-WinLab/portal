import { and, desc, isNotNull, isNull, lt, or, gte, sql } from "drizzle-orm"
import { z } from "zod"

import { defineAction } from "@/lib/actions/define"
import { db } from "@/lib/db"
import { mailOutbox } from "@/lib/db/schema"
import {
  MAX_ATTEMPTS,
  mailStatus,
  maskAddress,
  maskAddresses,
  recipientsOf,
} from "@/lib/mail-outbox"

// The outbox as portal admins see it: whether each mail went out and why not.
// Bodies (text, html, ics) are never read: some hold a link token.

/** The only columns read; no body among them. */
export const outboxColumns = {
  id: mailOutbox.id,
  kind: mailOutbox.kind,
  to: mailOutbox.to,
  // Read only to mask the row's own recipients in last_error; never shown.
  bcc: mailOutbox.bcc,
  bccCount: sql<number>`cardinality(${mailOutbox.bcc})`,
  subject: mailOutbox.subject,
  createdAt: mailOutbox.createdAt,
  sentAt: mailOutbox.sentAt,
  nextAttemptAt: mailOutbox.nextAttemptAt,
  attempts: mailOutbox.attempts,
  lastError: mailOutbox.lastError,
}

/** The rows a status covers, the same split mailStatus makes. */
export function statusCondition(status: "queued" | "sent" | "failed") {
  if (status === "sent") return isNotNull(mailOutbox.sentAt)
  if (status === "failed")
    return and(
      isNull(mailOutbox.sentAt),
      or(
        isNull(mailOutbox.nextAttemptAt),
        gte(mailOutbox.attempts, MAX_ATTEMPTS)
      )
    )
  return and(
    isNull(mailOutbox.sentAt),
    isNotNull(mailOutbox.nextAttemptAt),
    lt(mailOutbox.attempts, MAX_ATTEMPTS)
  )
}

type OutboxRow = {
  id: string
  kind: string
  to: string[]
  bcc: string[]
  bccCount: number
  subject: string
  createdAt: Date
  sentAt: Date | null
  nextAttemptAt: Date | null
  attempts: number
  lastError: string | null
}

/** One row for the page and MCP: addresses masked, built field by field so
 * nothing else on the row can leak. */
export function outboxView(row: OutboxRow) {
  return {
    id: row.id,
    kind: row.kind,
    status: mailStatus(row),
    to: row.to.map(maskAddress),
    bccCount: row.bccCount,
    subject: row.subject,
    createdAt: row.createdAt,
    sentAt: row.sentAt,
    nextAttemptAt: row.nextAttemptAt,
    attempts: row.attempts,
    lastError: row.lastError && maskAddresses(row.lastError, recipientsOf(row)),
  }
}

export type OutboxMail = ReturnType<typeof outboxView>

export const listMailOutbox = defineAction({
  name: "list_mail_outbox",
  admin: "portal",
  title: "寄信紀錄",
  description:
    "Lists recent mails in the portal's outbox for portal admins, newest first, each with its status (queued, sent or failed), kind, masked recipients, a bcc count, subject, times, attempts and masked last error. Never returns mail bodies. Filter by status, or by recipient (an email address, matched in to or bcc, any case); limit defaults to 50, at most 200.",
  kind: "query",
  input: z.object({
    status: z.enum(["queued", "sent", "failed"]).optional(),
    recipient: z.string().email("收件人格式不對").optional(),
    limit: z.number().int().min(1).max(200).default(50),
  }),
  run: async (_actor, input) => {
    const rows = await db
      .select(outboxColumns)
      .from(mailOutbox)
      .where(
        and(
          input.status ? statusCondition(input.status) : undefined,
          input.recipient
            ? sql`exists (select 1 from unnest(${mailOutbox.to} || ${mailOutbox.cc} || ${mailOutbox.bcc}) a where lower(a) = lower(${input.recipient}))`
            : undefined
        )
      )
      .orderBy(desc(mailOutbox.createdAt))
      .limit(input.limit)
    return { mails: rows.map(outboxView) }
  },
})
