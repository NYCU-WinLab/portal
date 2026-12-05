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

export type MailErrorClass = "recipient" | "smtp"

/** Whose problem a failed send is. "recipient" gives the mail up for good
 * and clears a redacted body, so it is deliberately narrow: only a
 * permanent (5xx) refusal of the recipients at RCPT TO, where nodemailer
 * throws EENVELOPE with command "RCPT TO". EENVELOPE at MAIL FROM (a wrong
 * MAIL_FROM), at DATA or from its own checks (command "API"), and a 4xx
 * deferral at RCPT TO, are the server's, as is anything else: connection,
 * timeout, login, or Gmail's 5.4.5 sending limit. Those are retried. */
export function classify(error: unknown): MailErrorClass {
  if (typeof error !== "object" || error === null) return "smtp"
  const { code, command, responseCode, response } = error as {
    code?: unknown
    command?: unknown
    responseCode?: unknown
    response?: unknown
  }
  const permanent = typeof responseCode === "number" && responseCode >= 500
  const limit = typeof response === "string" && /\b5\.4\.5\b/.test(response)
  return code === "EENVELOPE" && command === "RCPT TO" && permanent && !limit
    ? "recipient"
    : "smtp"
}

/** What one attempt at a mail leaves in its row, given the attempt's
 * error (null when it was sent) and the database's now(). A mail the
 * sender is done with, sent or given up, gets no next attempt time and
 * loses a redacted body. A server error ends the run: the rest waits for
 * the next one rather than hammer a failing server. */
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
  const lastError = maskAddresses(
    error instanceof Error ? error.message : String(error)
  )
  if (errorClass === "smtp" && attempts < MAX_ATTEMPTS)
    return {
      set: {
        attempts,
        lastError,
        nextAttemptAt: new Date(now.getTime() + retryDelay(attempts)),
      },
      outcome: "retry" as const,
      errorClass,
      endRun: true,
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
    endRun: errorClass === "smtp",
  }
}

/** How long the oldest queued mail may wait before the sender alerts. */
export const STUCK_AFTER = 15 * MINUTE

/** What to log about the queue, or null when nothing is stuck: mail that
 * has waited past STUCK_AFTER, whether SMTP is missing, the sender has
 * stopped or Gmail has been failing for a while. */
export function stuckReport(
  queued: { count: number; oldest: Date | null },
  now: Date,
  smtpConfigured: boolean
) {
  if (!queued.count || !queued.oldest) return null
  const waited = now.getTime() - queued.oldest.getTime()
  if (waited <= STUCK_AFTER) return null
  return {
    count: queued.count,
    oldestMinutes: Math.floor(waited / MINUTE),
    smtpConfigured,
  }
}
