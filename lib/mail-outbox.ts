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
