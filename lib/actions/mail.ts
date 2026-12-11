// The outbox. queueMail adds a mail inside the caller's transaction; the
// sender in this process picks up the mail that is due after every
// mutation (the same NOTIFY that refreshes pages) and once a minute, so a
// mail survives a restart or an SMTP outage and goes out once it can.
// classify decides what a failure does: a missing recipient or a refused
// message gives that mail up, a busy recipient backs that mail off
// (retryDelay), and a server error charges no mail but pauses the whole
// sender (pauseAfter), so an outage or Gmail's sending limit loses nothing;
// only a server error shown to be the mail's own (another mail sends, or
// it keeps failing alone, afterLoneSuspect) is charged as transient, and a
// lone charge does not pause the sender.
import { and, asc, count, eq, isNull, lt, lte, min, ne, sql } from "drizzle-orm"

import { announceChange, onChange } from "@/lib/actions/changes"
import { db, type Db } from "@/lib/db"
import { mailOutbox } from "@/lib/db/schema"
import { mailConfigured, sendMail, type QueuedMail } from "@/lib/mail"
import {
  accountWide,
  afterAttempt,
  afterLoneSuspect,
  MAX_ATTEMPTS,
  errorText,
  pauseAfter,
  recipientsOf,
  SENDER_READY,
  senderPaused,
  stuckReport,
  type LoneSuspect,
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
// The mail the sender keeps failing on alone, and how many runs in a row
// (afterLoneSuspect). Memory only, like the pause: a restart starts over.
let lone: LoneSuspect | null = null

/** The sender's current pause, for the stuck alert and tests. */
export const senderPause = () => pause

/** Forgets the pause and the lone-suspect streak; for tests. */
export function resetSenderPause() {
  pause = SENDER_READY
  lone = null
}

/** Ends the pause now but keeps its count and the lone-suspect streak, as
 * if its time had passed; for tests. */
export function endSenderPause() {
  pause = { ...pause, until: null }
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

// Pauses the sender (pauseAfter, or afterLoneSuspect's) and says so on the
// run's span.
function pauseSender(next: SenderPause) {
  pause = next
  setSpanAttributes({
    "mail.error_class": "server",
    "mail.sending_limit": pause.limit,
    "mail.paused_until": pause.until?.toISOString(),
    "mail.server_failures": pause.failures,
  })
}

async function drain() {
  if (!mailConfigured()) return
  let changed = false
  // A mail whose server error might be its own (not accountWide), held
  // uncharged while the run tries the mail behind it.
  let suspect = null as Suspect | null
  try {
    for (;;) {
      // Each mail is claimed and sent in its own transaction; SKIP LOCKED
      // keeps a second process from sending it twice. A mail just tried is
      // no longer due, so each is tried at most once per run; the suspect
      // is still due, so it is left out by id.
      const skip: string | null = suspect?.mail.id ?? null
      const step: Step | null = await db.transaction(async (tx) => {
        const [claimed] = await tx
          .select({ mail: mailOutbox, now: dbNow })
          .from(mailOutbox)
          .where(
            and(
              isNull(mailOutbox.sentAt),
              lt(mailOutbox.attempts, MAX_ATTEMPTS),
              lte(mailOutbox.nextAttemptAt, sql`now()`),
              skip ? ne(mailOutbox.id, skip) : undefined
            )
          )
          .orderBy(asc(mailOutbox.nextAttemptAt), asc(mailOutbox.createdAt))
          .limit(1)
          .for("update", { skipLocked: true })
        if (!claimed) return null
        return sendOne(tx, claimed.mail, claimed.now)
      })
      if (!step) break
      changed = true
      if (step.result.outcome === "sent") {
        pause = SENDER_READY
        lone = null
        // The server sends: the suspect's error was its own after all.
        if (suspect) await chargeSuspect(suspect, step.now)
        suspect = null
        continue
      }
      if (step.result.errorClass !== "server") continue
      if (!suspect && !accountWide(step.error)) {
        suspect = { mail: step.mail, error: step.error, now: step.now }
        continue
      }
      // An account-wide error, or a second server error in a row: the
      // server is the problem. The suspect stays uncharged and its lone
      // streak is over.
      pauseSender(
        pauseAfter(pause, step.error, new Date(), recipientsOf(step.mail))
      )
      suspect = null
      lone = null
      return
    }
    // No other due mail to tell the suspect's error from the server's: it
    // is the lone suspect, and the sender pauses. Once the same mail has
    // been the lone suspect too often in a row it is charged instead, so it
    // cannot be retried forever; then the sender does not pause but keeps
    // its pause state as it was (afterLoneSuspect says why), and the mail
    // waits out its own retryDelay while new mail goes out.
    if (suspect) {
      const next = afterLoneSuspect(
        { pause, lone },
        suspect.mail.id,
        suspect.error,
        new Date(),
        recipientsOf(suspect.mail)
      )
      lone = next.lone
      if (next.charge) await chargeSuspect(suspect, suspect.now)
      else pauseSender(next.pause)
    }
  } finally {
    if (changed) await announceChange(MAIL_CHANGE).catch(() => {})
  }
}

// Charges a suspect as transient once another mail went out in the same
// run, or once it has been the lone suspect too often: attempts + 1 and
// retryDelay, given up after MAX_ATTEMPTS, so a mail
// whose own failure looks like the server's cannot hold the queue for
// good. The attempts check skips a row that changed since it was tried.
function chargeSuspect(suspect: Suspect, now: Date) {
  const { mail, error } = suspect
  const attempt = mail.attempts + 1
  return traced(
    `mail charge ${mail.kind}`,
    { "mail.id": mail.id, "mail.kind": mail.kind, "mail.attempt": attempt },
    async () => {
      const result = afterAttempt(mail, error, now, "transient")
      await db
        .update(mailOutbox)
        .set(result.set)
        .where(
          and(
            eq(mailOutbox.id, mail.id),
            isNull(mailOutbox.sentAt),
            eq(mailOutbox.attempts, mail.attempts)
          )
        )
      setSpanAttributes({
        "mail.outcome": result.outcome,
        "mail.error_class": "transient",
      })
      if (result.outcome === "given_up")
        reportGivenUp(mail, attempt, "transient")
    }
  )
}

// A given-up mail marks its span failed and logs, recorded, never thrown:
// a throw would roll back the row's update. A retry stays OK: the mail is
// still on its way.
function reportGivenUp(mail: OutboxRow, attempts: number, errorClass: string) {
  markSpanError("mail given up")
  emitErrorLog(new Error("mail given up"), {
    "mail.id": mail.id,
    "mail.kind": mail.kind,
    "mail.attempts": attempts,
    "mail.error_class": errorClass,
  })
}

type OutboxRow = typeof mailOutbox.$inferSelect
type Step = Awaited<ReturnType<typeof sendOne>>
type Suspect = { mail: OutboxRow; error: unknown; now: Date }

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
          cc: mail.cc,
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
      // stays OK: the mail is held, and the run's span says the sender paused
      // (or the drain charges it later, chargeSuspect).
      await tx
        .update(mailOutbox)
        .set(result.set)
        .where(eq(mailOutbox.id, mail.id))
      setSpanAttributes({
        "mail.outcome": result.outcome,
        "mail.error_class": result.errorClass ?? undefined,
      })
      if (error !== null)
        emitErrorLog(maskedError(error, recipientsOf(mail)), {
          "mail.id": mail.id,
          "mail.kind": mail.kind,
          "mail.attempt": attempt,
          "mail.error_class": result.errorClass ?? undefined,
          ...smtpDetails(error),
        })
      if (result.outcome === "given_up")
        reportGivenUp(mail, attempt, result.errorClass ?? "unknown")
      return { result, error, mail, now }
    }
  )
}

// The send's error for the log, its addresses (the mail's own recipients
// among them) masked; it keeps the error's name, so exception.type still
// says what failed.
function maskedError(error: unknown, recipients: readonly string[]) {
  const masked = new Error(errorText(error, recipients))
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

/** Logs an error when mail has been due for too long (stuckReport),
 * whatever the cause: SMTP not configured, the sender stopped, or paused on
 * a long outage or a sending limit, with the sender's last server error and
 * when its pause ends. Only due mail counts, measured from when it fell
 * due, so a mail waiting out its backoff raises nothing. Runs on every tick
 * of the timer, once that tick's run has settled. */
export async function checkStuck() {
  const [due] = await db
    .select({
      count: count(),
      dueSince: min(mailOutbox.nextAttemptAt),
      now: dbNow,
    })
    .from(mailOutbox)
    .where(
      and(
        isNull(mailOutbox.sentAt),
        lt(mailOutbox.attempts, MAX_ATTEMPTS),
        lte(mailOutbox.nextAttemptAt, sql`now()`)
      )
    )
  const report = stuckReport(due, due.now, mailConfigured(), pause)
  if (!report) return
  emitErrorLog(new Error("mail stuck in outbox"), {
    "mail.queued": report.count,
    "mail.overdue_minutes": report.overdueMinutes,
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
