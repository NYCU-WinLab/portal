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

/** When a queued mail that failed before will be tried again, or null when
 * that time is not ahead of now: a mail held while the sender is paused
 * keeps its past time, which is no retry time to show. */
export function upcomingRetry(
  mail: { attempts: number; nextAttemptAt: Date | null },
  now: Date
) {
  return mail.attempts > 0 && mail.nextAttemptAt && mail.nextAttemptAt > now
    ? mail.nextAttemptAt
    : null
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
// reply quoting the recipient: a local part with no spaces, quotes (an
// apostrophe only after its first character) or brackets, then a domain of
// one or more labels of letters in any script, digits and hyphens. A match
// starts only after a delimiter (an apostrophe counts as one there, so
// "'x@a.tw'" matches from the x), so a long run without an @ is scanned
// once, not once per character; the dot is not in the label class, so the
// domain cannot backtrack.
const ADDRESS =
  /(?<![^\s<>()[\]"',;:@])[^\s<>()[\]"',;:@][^\s<>()[\]",;:@]*@[\p{L}\p{M}\p{N}-]+(?:\.[\p{L}\p{M}\p{N}-]+)*/gu

// Outside a class, the u flag allows escaping only these characters.
const escapeRegExp = (text: string) =>
  text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")

/** A text with every address in it masked, for last_error, the logs, the
 * admin page and MCP. A mail's own recipients, when known, are masked by
 * exact match in any case first, which covers an address the general
 * pattern cannot see; it is one pass, so nothing is masked twice. */
export function maskAddresses(
  text: string,
  recipients: readonly string[] = []
) {
  const exact = [...new Set(recipients.filter(Boolean))]
    .sort((a, b) => b.length - a.length)
    .map(escapeRegExp)
  if (!exact.length) return text.replace(ADDRESS, maskAddress)
  const pattern = new RegExp(`${exact.join("|")}|${ADDRESS.source}`, "giu")
  return text.replace(pattern, maskAddress)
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
 * - message: this message or its envelope is refused (too large,
 *   malformed, unsafe content, too many recipients), or nodemailer's own
 *   checks refused the row before it reached Gmail; resending fails the
 *   same way, so it is given up too.
 * - transient: a recipient is only busy or out of storage; the mail backs
 *   off (retryDelay) and is given up after MAX_ATTEMPTS. The run goes on.
 * - server: anything else, the account's or the server's problem. The mail
 *   is not charged, the run ends and the sender pauses (pauseAfter). When
 *   the error is not plainly account-wide (accountWide), the drain first
 *   tries another due mail; if that one goes out, the first is charged as
 *   transient after all. When nothing else is due, the same mail may end
 *   LONE_SUSPECT_LIMIT runs in a row as the lone suspect uncharged; after
 *   that each further lone run charges it as transient without pausing
 *   (afterLoneSuspect), so a lone bad mail waits out its own backoff, mail
 *   queued meanwhile goes out, and it is given up within hours (the worst
 *   case is under afterLoneSuspect). It is never charged when
 *   the mail behind it fails with a server error too, or when its error is
 *   on the account-wide list (say a 5.7.x refusal of its only recipient):
 *   that is the server's problem, the mail waits, and the stuck alert
 *   reports it. */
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

const invalidSender = (error: { message?: unknown }) =>
  typeof error.message === "string" &&
  error.message.startsWith("Invalid sender")

type SmtpFailure = {
  message?: unknown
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

// The message or its envelope is refused: 5.3.4 too large, 5.6.0
// malformed, 552 5.7.0 content blocked as a security issue (550 5.7.0 is
// "sending denied", the account's problem, so the reply code is checked
// too), and Gmail's recipient count per transaction, 550 5.5.3 "Too many
// recipients for this sender" and 452 4.5.3 "Your message has too many
// recipients" or "Domain policy size per transaction exceeded": the same
// envelope is refused the same way however often it is sent.
function refusesMessage(error: SmtpFailure) {
  const code = replyCode(error)
  const status = enhancedStatus(error.response)
  if (code === null) return false
  return (
    (code >= 500 && (status === "5.3.4" || status === "5.6.0")) ||
    (code === 552 && status === "5.7.0") ||
    (code === 550 && status === "5.5.3") ||
    (code === 452 && status === "4.5.3")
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
  // nodemailer's own checks before anything is sent ("Invalid recipient",
  // "No recipients defined", "Invalid DSN"): bad data in this row, which
  // never reached Gmail. "Invalid sender" is not the row's: the sender is
  // MAIL_FROM, the same for every mail, so it stays "server".
  if (top.code === "EENVELOPE" && top.command === "API" && !invalidSender(top))
    return "message"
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
    if (kinds.every((kind) => kind === "recipient" || kind === "message"))
      return "message"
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

// nodemailer's codes for a connection that failed or timed out
// (smtp-connection and smtp-transport). ESTREAM, a failure building this
// message, and EMESSAGE/EENVELOPE are judged by their reply instead.
const CONNECTION_CODES = new Set([
  "ECONNECTION",
  "ETIMEDOUT",
  "ESOCKET",
  "EDNS",
  "ETLS",
])
// Codes about the session or setup, never one mail: a refused login, a
// protocol error, and REQUIRETLS the server or connection cannot do.
const SESSION_CODES = new Set(["EAUTH", "EPROTOCOL", "EREQUIRETLS"])

/** A server error that is plainly about the account or the server, never
 * one mail: a connection failure or timeout with no reply, a refused login
 * (EAUTH) or other session error, nodemailer refusing MAIL_FROM ("Invalid
 * sender"), a sending limit, a 421 or 454 reply, or a 5.7.x policy or
 * relay refusal (in any reply, refused recipients included). The sender
 * pauses on these at once. Any other server error might be the mail's own,
 * so the drain tries another mail before it pauses. */
export function accountWide(error: unknown) {
  const top = failure(error)
  if (typeof top.code === "string" && SESSION_CODES.has(top.code)) return true
  if (top.code === "EENVELOPE" && top.command === "API" && invalidSender(top))
    return true
  if (
    typeof top.code === "string" &&
    CONNECTION_CODES.has(top.code) &&
    typeof top.response !== "string"
  )
    return true
  if (isSendingLimit(error)) return true
  return replies(error).some(
    ({ code, status }) =>
      code === 421 || code === 454 || Boolean(status?.startsWith("5.7."))
  )
}

/** A mail's recipients, to and bcc, for masking its own errors. */
export const recipientsOf = (mail: {
  to?: readonly string[]
  cc?: readonly string[] | null
  bcc?: readonly string[] | null
}) => [...(mail.to ?? []), ...(mail.cc ?? []), ...(mail.bcc ?? [])]

/** A failure's message for last_error and the logs, addresses masked,
 * the failed mail's own recipients among them when given. */
export function errorText(error: unknown, recipients?: readonly string[]) {
  return maskAddresses(
    error instanceof Error ? error.message : String(error),
    recipients
  )
}

/** What one attempt at a mail leaves in its row, given the attempt's
 * error (null when it was sent) and the database's now(). A mail the
 * sender is done with, sent or given up, gets no next attempt time and
 * loses a redacted body. A server error changes only last_error, so the
 * mail keeps its attempts and stays due, and ends the run: the sender
 * pauses rather than hammer a failing server. */
export function afterAttempt(
  mail: {
    attempts: number
    redactAfterSend: boolean
    /** The mail's recipients, masked in last_error by exact match. */
    to?: readonly string[]
    cc?: readonly string[]
    bcc?: readonly string[]
  },
  error: unknown,
  now: Date,
  /** The class when the drain knows better than classify: "transient" for
   * a server error another mail's send proved to be this mail's own, or
   * one the mail kept hitting alone (loneSuspectAfter). */
  knownClass?: MailErrorClass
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
  const errorClass = knownClass ?? classify(error)
  const lastError = errorText(error, recipientsOf(mail))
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
  now: Date,
  /** The recipients of the mail that failed, masked by exact match. */
  recipients?: readonly string[]
): SenderPause {
  const failures = state.failures + 1
  const limit = isSendingLimit(error)
  return {
    failures,
    limit,
    lastError: errorText(error, recipients),
    until: new Date(
      now.getTime() + (limit ? LIMIT_PAUSE : retryDelay(failures))
    ),
  }
}

/** How many runs in a row the same mail may be the lone suspect, uncharged,
 * before each further one charges it. */
export const LONE_SUSPECT_LIMIT = 3

/** The mail the sender last paused on as the lone suspect (a server error
 * that might be its own, with no other due mail to tell), and how many
 * runs in a row it has been. Kept in memory beside the pause. */
export type LoneSuspect = { mailId: string; runs: number }

/** The streak after one more run that ended with this mail as the lone
 * suspect, and whether to charge it as transient this time: only once it
 * has been the lone suspect LONE_SUSPECT_LIMIT times in a row. The drain
 * clears the streak when a mail sends or a pause has other evidence (an
 * account-wide error, or a second mail's server error); a different mail
 * starts it over here. A charged mail is not due during its backoff, so it
 * cannot be the suspect then; when it fails alone again the streak is still
 * past the limit, so it is charged again, until it is given up. */
export function loneSuspectAfter(state: LoneSuspect | null, mailId: string) {
  const runs = state?.mailId === mailId ? state.runs + 1 : 1
  return { state: { mailId, runs }, charge: runs > LONE_SUSPECT_LIMIT }
}

/** The sender after a run that ended with this mail as the lone suspect:
 * the streak (loneSuspectAfter), whether to charge the mail, and the
 * pause. An uncharged lone suspect pauses the sender (pauseAfter), as
 * nothing told its error from the server's. A charged one does not: the
 * failure is now taken as the mail's own, so the mail waits out its own
 * retryDelay and mail queued meanwhile is sent without waiting behind it.
 * The pause is then returned as it was, not reset to SENDER_READY: the
 * drain runs only when the sender is not paused, so its time has already
 * passed and the sender is ready either way; but nothing went out, and only
 * a sent mail proves the server works, so the count of server errors and
 * the last one stay. If the error was the server's after all, the next
 * pause steps on from that count rather than from one minute.
 *
 * Worst case from the first failure to given_up, for a mail with no
 * attempts, a sender that starts ready and no other mail sending or
 * failing meanwhile: lone pauses of 1, 5 and 15 minutes, so runs at 0, 1
 * and 6 minutes; the run at 21 minutes is the first charge (attempts 1),
 * and from there the mail's retryDelay of 1, 5, 15 and 60 minutes brings
 * charges at 22, 27, 42 and 102 minutes, the last (attempts 5) giving it
 * up: 102 minutes, 1 h 42 min, plus up to a minute per run (seven waits)
 * for the one-minute timer. If the sender is already at the 60-minute step
 * from earlier server errors with no mail sent since, the three lone pauses
 * are an hour each: 180 + 1 + 5 + 15 + 60 = 261 minutes, 4 h 21 min. */
export function afterLoneSuspect(
  sender: { pause: SenderPause; lone: LoneSuspect | null },
  mailId: string,
  error: unknown,
  now: Date,
  /** The recipients of the mail that failed, masked by exact match. */
  recipients?: readonly string[]
) {
  const next = loneSuspectAfter(sender.lone, mailId)
  return {
    lone: next.state,
    charge: next.charge,
    pause: next.charge
      ? sender.pause
      : pauseAfter(sender.pause, error, now, recipients),
  }
}

export function senderPaused(state: SenderPause, now: Date) {
  return state.until !== null && now < state.until
}

/** How long a due mail may go unsent before the sender alerts. */
export const STUCK_AFTER = 15 * MINUTE

/** What to log about the queue, or null when nothing is stuck. checkStuck
 * counts only mail that is due (its next attempt time has passed) and
 * passes the earliest of those times, so a mail waiting out a backoff never
 * alerts; mail due for longer than STUCK_AFTER does, whether SMTP is
 * missing, the sender has stopped or is paused on server errors. A held
 * mail keeps its past next attempt time, so a long pause is always
 * reported. A fresh mail is due from its creation, so for it the overdue
 * time is its age. */
export function stuckReport(
  due: { count: number; dueSince: Date | null },
  now: Date,
  smtpConfigured: boolean,
  sender: SenderPause
) {
  if (!due.count || !due.dueSince) return null
  const overdue = now.getTime() - due.dueSince.getTime()
  if (overdue <= STUCK_AFTER) return null
  return {
    count: due.count,
    overdueMinutes: Math.floor(overdue / MINUTE),
    smtpConfigured,
    senderError: sender.lastError,
    sendingLimit: sender.limit,
    pausedUntil: senderPaused(sender, now) ? sender.until : null,
  }
}
