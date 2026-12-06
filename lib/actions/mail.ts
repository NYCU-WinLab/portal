// The outbox. queueMail adds a mail inside the caller's transaction; the
// sender in this process picks up the mail that is due after every
// mutation (the same NOTIFY that refreshes pages) and once a minute, so a
// mail survives a restart or an SMTP outage and goes out once it can.
// classify decides what a failure does: a missing recipient or a refused
// message gives that mail up, a busy recipient backs that mail off
// (retryDelay), and a server error charges no mail but pauses the whole
// sender (pauseAfter), so an outage or Gmail's sending limit loses nothing.
import {
  and,
  asc,
  count,
  eq,
  isNotNull,
  isNull,
  lt,
  lte,
  min,
  sql,
} from "drizzle-orm"

import { announceChange, onChange } from "@/lib/actions/changes"
import { db, type Db } from "@/lib/db"
import { mailOutbox } from "@/lib/db/schema"
import { mailConfigured, sendMail, type QueuedMail } from "@/lib/mail"
import {
  afterAttempt,
  MAX_ATTEMPTS,
  maskAddresses,
  pauseAfter,
  SENDER_READY,
  senderPaused,
  stuckReport,
  type SenderPause,
} from "@/lib/mail-outbox"
import {
  emitErrorLog,
  markSpanError,
  setSpanAttributes,
  traced,
} from "@/lib/otel"

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0]

/** Queues mail; pass the action's transaction so it commits with the
 * change. Returns the outbox id, or null when there is no recipient.
 * Build its text and html with mailBody. */
export async function queueMail(tx: Db | Tx, mail: QueuedMail) {
  if (!mail.to.length && !mail.bcc?.length) return null
  const [row] = await tx
    .insert(mailOutbox)
    .values(mail)
    .returning({ id: mailOutbox.id })
  return row.id
}

/** What the sender announces after a run that changed the outbox, so open
 * pages refresh; the sender itself ignores it. */
export const MAIL_CHANGE = "mail_outbox"

let sending: Promise<void> | null = null

// The pause after server errors, in this process's memory (one web
// process). A restart forgets it: the sender tries the head mail once and,
// if the server still refuses, pauses again from one minute.
let pause: SenderPause = SENDER_READY

/** The sender's current pause, for the stuck alert and tests. */
export const senderPause = () => pause

/** Forgets the pause; for tests. */
export function resetSenderPause() {
  pause = SENDER_READY
}

/** Sends what is due; overlapping calls share one run. While the sender is
 * paused after a server error it sends nothing, whoever asks. */
export function sendQueued() {
  if (senderPaused(pause, new Date())) return Promise.resolve()
  sending ??= traced("mail drain", {}, drain).finally(() => {
    sending = null
  })
  return sending
}

// The database's clock, read in the same query, so the retry times the
// sender writes compare cleanly with the now() that picks due mail.
const dbNow = sql`now()`.mapWith(mailOutbox.createdAt)

async function drain() {
  if (!mailConfigured()) return
  let changed = false
  try {
    for (;;) {
      // Each mail is claimed and sent in its own transaction; SKIP LOCKED
      // keeps a second process from sending it twice. A mail just tried is
      // no longer due, so each is tried at most once per run.
      const step = await db.transaction(async (tx) => {
        const [claimed] = await tx
          .select({ mail: mailOutbox, now: dbNow })
          .from(mailOutbox)
          .where(
            and(
              isNull(mailOutbox.sentAt),
              lt(mailOutbox.attempts, MAX_ATTEMPTS),
              lte(mailOutbox.nextAttemptAt, sql`now()`)
            )
          )
          .orderBy(asc(mailOutbox.nextAttemptAt), asc(mailOutbox.createdAt))
          .limit(1)
          .for("update", { skipLocked: true })
        if (!claimed) return null
        return sendOne(tx, claimed.mail, claimed.now)
      })
      if (!step) return
      changed = true
      if (step.result.outcome === "sent") pause = SENDER_READY
      if (step.result.errorClass === "server") {
        pause = pauseAfter(pause, step.error, new Date())
        setSpanAttributes({
          "mail.error_class": "server",
          "mail.sending_limit": pause.limit,
          "mail.paused_until": pause.until?.toISOString(),
          "mail.server_failures": pause.failures,
        })
      }
      if (step.result.endRun) return
    }
  } finally {
    if (changed) await announceChange(MAIL_CHANGE).catch(() => {})
  }
}

type OutboxRow = typeof mailOutbox.$inferSelect

// One attempt at one mail, in a span of its own. The send's error is caught
// here, so the span never records the raw SMTP reply, which quotes
// addresses; the span carries the outcome and the error class instead.
function sendOne(tx: Tx, mail: OutboxRow, now: Date) {
  const attempt = mail.attempts + 1
  return traced(
    `mail send ${mail.kind}`,
    { "mail.id": mail.id, "mail.kind": mail.kind, "mail.attempt": attempt },
    async () => {
      let error: unknown = null
      try {
        await sendMail({
          to: mail.to,
          bcc: mail.bcc,
          subject: mail.subject,
          text: mail.text,
          html: mail.html ?? undefined,
          replyTo: mail.replyTo ?? undefined,
          ics: mail.ics ?? undefined,
          icsMethod:
            mail.icsMethod === "CANCEL" || mail.icsMethod === "REQUEST"
              ? mail.icsMethod
              : undefined,
        })
      } catch (thrown) {
        error = thrown ?? new Error("send failed")
      }
      const result = afterAttempt(mail, error, now)
      // A server error charges no mail (only last_error changes) and its span
      // stays OK: the mail is held, and the run's span says the sender paused.
      await tx
        .update(mailOutbox)
        .set(result.set)
        .where(eq(mailOutbox.id, mail.id))
      setSpanAttributes({
        "mail.outcome": result.outcome,
        "mail.error_class": result.errorClass ?? undefined,
      })
      if (error !== null)
        emitErrorLog(maskedError(error), {
          "mail.id": mail.id,
          "mail.kind": mail.kind,
          "mail.attempt": attempt,
          "mail.error_class": result.errorClass ?? undefined,
          ...smtpDetails(error),
        })
      if (result.outcome === "given_up") {
        // A retry stays OK: the mail is still on its way.
        markSpanError("mail given up")
        emitErrorLog(new Error("mail given up"), {
          "mail.id": mail.id,
          "mail.kind": mail.kind,
          "mail.attempts": attempt,
          "mail.error_class": result.errorClass ?? undefined,
        })
      }
      return { result, error }
    }
  )
}

// The send's error for the log, its addresses masked; it keeps the
// error's name, so exception.type still says what failed.
function maskedError(error: unknown) {
  const masked = new Error(
    maskAddresses(error instanceof Error ? error.message : String(error))
  )
  if (error instanceof Error) masked.name = error.name
  return masked
}

// nodemailer's error fields that carry no address: its code (EENVELOPE,
// ECONNECTION…), the SMTP command and the reply's numeric code.
function smtpDetails(error: unknown) {
  if (typeof error !== "object" || error === null) return {}
  const { code, command, responseCode } = error as Record<string, unknown>
  return {
    "smtp.code": typeof code === "string" ? code : undefined,
    "smtp.command": typeof command === "string" ? command : undefined,
    "smtp.response_code":
      typeof responseCode === "number" ? responseCode : undefined,
  }
}

/** Logs an error when the oldest queued mail has waited too long
 * (stuckReport), whatever the cause: SMTP not configured, the sender
 * stopped, or paused on a long outage or a sending limit, with the
 * sender's last server error and when its pause ends. Runs on every tick
 * of the timer, once that tick's run has settled. */
export async function checkStuck() {
  const [queued] = await db
    .select({
      count: count(),
      oldest: min(mailOutbox.createdAt),
      now: dbNow,
    })
    .from(mailOutbox)
    .where(
      and(
        isNull(mailOutbox.sentAt),
        isNotNull(mailOutbox.nextAttemptAt),
        lt(mailOutbox.attempts, MAX_ATTEMPTS)
      )
    )
  const report = stuckReport(queued, queued.now, mailConfigured(), pause)
  if (!report) return
  emitErrorLog(new Error("mail stuck in outbox"), {
    "mail.queued": report.count,
    "mail.oldest_minutes": report.oldestMinutes,
    "smtp.configured": report.smtpConfigured,
    "mail.sender_error": report.senderError ?? undefined,
    "mail.sending_limit": report.sendingLimit,
    "mail.paused_until": report.pausedUntil?.toISOString(),
  })
}

/** Starts the sender; called once per server process from instrumentation.
 * The timer always runs, so mail stuck because SMTP is not configured still
 * raises an alert; only a configured server sends. The stuck check waits
 * for the tick's run to settle, and the first one comes a minute after
 * start, so mail that was due at boot is not reported before it is tried. */
export async function startMailSender() {
  const configured = mailConfigured()
  const run = () => (configured ? sendQueued().catch(() => {}) : undefined)
  const tick = async () => {
    try {
      await run()
    } finally {
      await checkStuck().catch((error) =>
        emitErrorLog(error, { "mail.check": "stuck" })
      )
    }
  }
  if (configured)
    await onChange((action) => {
      // The sender's own announcement, and job progress, change no mail.
      if (action === MAIL_CHANGE || action.startsWith("progress:")) return
      void run()
    }).catch(() => {})
  setInterval(() => void tick(), 60_000).unref()
  void run()
}
