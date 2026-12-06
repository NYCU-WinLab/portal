// What the outbox keeps of a mail once it is out of the sender's hands.
// A mail queued with redact_after_send carries a secret in its body (a link
// token); sending it, or giving up on it, blanks the body so the secret does
// not stay in mail_outbox.

/** The columns to set in the update that marks a mail sent or given up. */
export function outboxBodyAfterSend(redact: boolean) {
  return redact ? { text: "", html: null } : {}
}

/** How often the sender tries a mail before giving up on it. */
export const MAX_ATTEMPTS = 5

/** Where a queued mail stands. A null nextAttemptAt means the sender will
 * never try it again; the attempts check covers a row an older image gave up
 * on, which still has a next attempt time. */
export function mailStatus(mail: {
  sentAt: Date | null
  attempts: number | null
  nextAttemptAt: Date | null
}) {
  if (mail.sentAt) return "sent" as const
  if (mail.nextAttemptAt === null || (mail.attempts ?? 0) >= MAX_ATTEMPTS)
    return "failed" as const
  return "queued" as const
}

/** An address as admins and logs see it: the first two characters of the
 * local part (one when it has two or fewer) and the whole domain, so
 * "10abc@gmail.com" becomes "10***@gmail.com". */
export function maskAddress(address: string) {
  const at = address.lastIndexOf("@")
  const local = at < 0 ? address : address.slice(0, at)
  const domain = at < 0 ? "" : address.slice(at)
  return `${local.slice(0, local.length > 2 ? 2 : 1)}***${domain}`
}

// Anything that looks like an address inside a longer text, such as an SMTP
// reply quoting the recipient: no spaces, quotes or brackets, and a dotted
// domain.
const ADDRESS = /[^\s<>()[\]"',;:@]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g

/** A text with every address in it masked, for last_error and the logs. */
export function maskAddresses(text: string) {
  return text.replace(ADDRESS, maskAddress)
}

const MINUTE = 60_000
const RETRY_MINUTES = [1, 5, 15, 60]

/** How long the sender waits after a mail's nth failed attempt (1 to 4)
 * before trying it again. The fifth failure gives it up. */
export function retryDelay(attempts: number) {
  const step = Math.min(Math.max(attempts, 1), RETRY_MINUTES.length)
  return RETRY_MINUTES[step - 1] * MINUTE
}

/** The enhanced status code (RFC 3463) at the start of an SMTP reply, such
 * as "5.1.1" in "550-5.1.1 The email account…", or null when the reply has
 * none. A multi-line reply repeats it on every line; the first is read.
 * Its class must match the reply's (a 5xx reply carries a 5.x.x code). */
export function enhancedStatus(reply: unknown) {
  if (typeof reply !== "string") return null
  const match = /^([245])\d\d[ -]([245])(\.\d{1,3}\.\d{1,3})\b/.exec(reply)
  return match && match[1] === match[2] ? match[2] + match[3] : null
}

/** Whose problem a failed send is, which decides what the sender does:
 * - recipient: every recipient does not exist or cannot take mail; the
 *   mail is given up at once and the run goes on.
 * - message: the server refuses this message itself (too large, malformed,
 *   unsafe content); resending fails the same way, so it is given up too.
 * - transient: a recipient is only busy or out of storage; the mail backs
 *   off (retryDelay) and is given up after MAX_ATTEMPTS. The run goes on.
 * - server: anything else, the account's or the server's problem. The mail
 *   is not charged, the run ends and the sender pauses (pauseAfter). */
export type MailErrorClass = "recipient" | "message" | "transient" | "server"

// Codes about the recipient's mailbox, trusted only in a refusal at RCPT
// TO. 5.1.7 and 5.1.8 are about the sender's address and stay "server".
const MISSING_RECIPIENT = new Set([
  "5.1.1",
  "5.1.2",
  "5.1.3",
  "5.1.6",
  "5.2.1",
  "5.2.2",
])
// Google: 450 4.2.1 receiving mail too quickly, 452 4.2.2 out of storage.
const BUSY_RECIPIENT = new Set(["4.2.1", "4.2.2"])

type SmtpFailure = {
  code?: unknown
  command?: unknown
  response?: unknown
  responseCode?: unknown
  rejectedErrors?: unknown
}

const failure = (error: unknown): SmtpFailure =>
  typeof error === "object" && error !== null ? (error as SmtpFailure) : {}

const replyCode = (error: SmtpFailure) =>
  typeof error.responseCode === "number" ? error.responseCode : null

// The message itself is refused: 5.3.4 too large, 5.6.0 malformed, and
// 552 5.7.0 content blocked as a security issue (550 5.7.0 is "sending
// denied", the account's problem, so the reply code is checked too).
function refusesMessage(error: SmtpFailure) {
  const code = replyCode(error)
  const status = enhancedStatus(error.response)
  if (code === null || code < 500) return false
  return (
    status === "5.3.4" ||
    status === "5.6.0" ||
    (code === 552 && status === "5.7.0")
  )
}

// Each refused recipient's own error, when nodemailer refused them all at
// RCPT TO; its top-level reply is only the first deferral or the last one.
function refusedRecipients(error: SmtpFailure) {
  if (error.code !== "EENVELOPE" || error.command !== "RCPT TO") return null
  const list = error.rejectedErrors
  if (!Array.isArray(list) || !list.length) return null
  return list.map(failure)
}

/** Whose problem a failed send is (MailErrorClass). A wrong "recipient",
 * "message" or "transient" charges or gives up a mail that did nothing
 * wrong, so each needs every refused recipient to agree; anything unclear
 * is "server", which loses no mail. */
export function classify(error: unknown): MailErrorClass {
  const top = failure(error)
  const recipients = refusedRecipients(top)
  if (recipients) {
    const kinds = recipients.map((one) => {
      const code = replyCode(one)
      const status = enhancedStatus(one.response)
      if (code !== null && code >= 500 && MISSING_RECIPIENT.has(status ?? ""))
        return "recipient"
      if (code !== null && code < 500 && BUSY_RECIPIENT.has(status ?? ""))
        return "transient"
      if (refusesMessage(one)) return "message"
      return "server"
    })
    if (kinds.every((kind) => kind === "recipient")) return "recipient"
    // A busy recipient among missing ones: the mail cannot be split, so it
    // is tried again whole, and the missing ones are refused again.
    if (kinds.every((kind) => kind === "recipient" || kind === "transient"))
      return "transient"
    if (kinds.every((kind) => kind === "message")) return "message"
    return "server"
  }
  return refusesMessage(top) ? "message" : "server"
}

// Every reply in a failure: the top-level one and each refused recipient's.
function replies(error: unknown) {
  const top = failure(error)
  const list = Array.isArray(top.rejectedErrors)
    ? top.rejectedErrors.map(failure)
    : []
  return [top, ...list].map((one) => ({
    code: replyCode(one),
    status: enhancedStatus(one.response),
    text: typeof one.response === "string" ? one.response : "",
  }))
}

/** A server error that says the account may not send for a while, which
 * Google may hold for up to 24 hours: 5.4.5 (daily sending limit), 550
 * 5.7.1 that names a sending or relay limit, 4.7.28 (rate limited as
 * unsolicited), and 454 4.7.0 "Too many login attempts", where trying
 * again sooner only extends the lockout. */
export function isSendingLimit(error: unknown) {
  return replies(error).some(
    ({ code, status, text }) =>
      status === "5.4.5" ||
      status === "4.7.28" ||
      (code === 550 &&
        status === "5.7.1" &&
        /\b(sending|relay) limit\b/i.test(text)) ||
      (code === 454 &&
        status === "4.7.0" &&
        /too many (login|sign-?in) attempts/i.test(text))
  )
}

/** A failure's message for last_error and the logs, addresses masked. */
export function errorText(error: unknown) {
  return maskAddresses(error instanceof Error ? error.message : String(error))
}

/** What one attempt at a mail leaves in its row, given the attempt's
 * error (null when it was sent) and the database's now(). A mail the
 * sender is done with, sent or given up, gets no next attempt time and
 * loses a redacted body. A server error changes only last_error, so the
 * mail keeps its attempts and stays due, and ends the run: the sender
 * pauses rather than hammer a failing server. */
export function afterAttempt(
  mail: { attempts: number; redactAfterSend: boolean },
  error: unknown,
  now: Date
) {
  const attempts = mail.attempts + 1
  if (error === null)
    return {
      set: {
        sentAt: now,
        nextAttemptAt: null,
        attempts,
        ...outboxBodyAfterSend(mail.redactAfterSend),
      },
      outcome: "sent" as const,
      errorClass: null,
      endRun: false,
    }
  const errorClass = classify(error)
  const lastError = errorText(error)
  if (errorClass === "server")
    return {
      set: { lastError },
      outcome: "held" as const,
      errorClass,
      endRun: true,
    }
  if (errorClass === "transient" && attempts < MAX_ATTEMPTS)
    return {
      set: {
        attempts,
        lastError,
        nextAttemptAt: new Date(now.getTime() + retryDelay(attempts)),
      },
      outcome: "retry" as const,
      errorClass,
      endRun: false,
    }
  return {
    set: {
      attempts,
      lastError,
      nextAttemptAt: null,
      ...outboxBodyAfterSend(mail.redactAfterSend),
    },
    outcome: "given_up" as const,
    errorClass,
    endRun: false,
  }
}

/** The sender's pause after server errors. It lives in the memory of the
 * one web process: a restart forgets it, tries the head mail once and, if
 * the server still refuses, pauses again from the start. */
export type SenderPause = {
  /** Server errors in a row since the last mail went out. */
  failures: number
  until: Date | null
  /** The last server error, masked. */
  lastError: string | null
  limit: boolean
}

export const SENDER_READY: SenderPause = {
  failures: 0,
  until: null,
  lastError: null,
  limit: false,
}

/** How long a sending limit pauses the sender; it tries again hourly for
 * as long as the limit lasts, giving no mail up. */
const LIMIT_PAUSE = 60 * MINUTE

/** The pause after one more server error: 1, 5, 15, then 60 minutes for
 * errors in a row, or 60 minutes at once for a sending limit. A sent mail
 * resets it to SENDER_READY. */
export function pauseAfter(
  state: SenderPause,
  error: unknown,
  now: Date
): SenderPause {
  const failures = state.failures + 1
  const limit = isSendingLimit(error)
  return {
    failures,
    limit,
    lastError: errorText(error),
    until: new Date(
      now.getTime() + (limit ? LIMIT_PAUSE : retryDelay(failures))
    ),
  }
}

export function senderPaused(state: SenderPause, now: Date) {
  return state.until !== null && now < state.until
}

/** How long the oldest queued mail may wait before the sender alerts. */
export const STUCK_AFTER = 15 * MINUTE

/** What to log about the queue, or null when nothing is stuck: mail that
 * has waited past STUCK_AFTER, whether SMTP is missing, the sender has
 * stopped or is paused on server errors. A held mail keeps its place in
 * the queue, so a long pause is always reported. */
export function stuckReport(
  queued: { count: number; oldest: Date | null },
  now: Date,
  smtpConfigured: boolean,
  sender: SenderPause
) {
  if (!queued.count || !queued.oldest) return null
  const waited = now.getTime() - queued.oldest.getTime()
  if (waited <= STUCK_AFTER) return null
  return {
    count: queued.count,
    oldestMinutes: Math.floor(waited / MINUTE),
    smtpConfigured,
    senderError: sender.lastError,
    sendingLimit: sender.limit,
    pausedUntil: senderPaused(sender, now) ? sender.until : null,
  }
}
