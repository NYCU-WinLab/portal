// Sends mail through the lab's Google Workspace over SMTP, as
// MAIL_FROM (an alias of the SMTP_USER mailbox). Only lib/actions/mail.ts
// calls it, after a mail is queued in mail_outbox.
import { createTransport, type Transporter } from "nodemailer"

import type { MailKind } from "@/lib/applications/domain/constants"

export type Mail = {
  to: string[]
  /** Recipients who must not see each other, such as the whole lab. */
  bcc?: string[]
  /** Copies every recipient sees. */
  cc?: string[]
  subject: string
  text: string
  html?: string
  /** Where replies go, such as RSVPs to whoever booked a meeting. */
  replyTo?: string
  /** A calendar invite: mail clients show it with Yes and No buttons. */
  ics?: string
  icsMethod?: "REQUEST" | "CANCEL"
}

/** What each queued mail is for; stored in mail_outbox.kind. */
export const OUTBOX_MAIL_KINDS = [
  "announcement",
  "approve_requested",
  "approve_completed",
  "receipt_uploaded",
  "receipt_reminder",
  "trip_reminder",
  "booking_invite",
  "booking_cancel",
  "meeting_teams_failed",
  "meeting_gitlab_failed",
  "series_booking_failed",
  "lab_meeting_title_reminder",
  "lab_meeting_announcement",
  "invitation",
  "inbox_item",
  "inbox_digest",
  "ssh_ca_expiry",
  "cloud_space",
  "cloud_volume",
  "cloud_recording",
] as const

export type OutboxMailKind =
  (typeof OUTBOX_MAIL_KINDS)[number] | `application_${MailKind}`

/** A mail as actions queue it: always with the html from mailBody
 * (lib/mail-body.ts), so every mail has the ui.winlab.tw look. */
export type QueuedMail = Mail & {
  html: string
  kind: OutboxMailKind
  /** The body holds a secret: the outbox blanks it once sent or given up. */
  redactAfterSend?: boolean
}

let transport: Transporter | null = null

/** False when SMTP is not configured; queued mail then waits. */
export const mailConfigured = () =>
  Boolean(process.env.SMTP_HOST && process.env.SMTP_USER)

export async function sendMail(mail: Mail) {
  transport ??= createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT ?? 465),
    secure: Number(process.env.SMTP_PORT ?? 465) === 465,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD },
    connectionTimeout: 10_000,
    socketTimeout: 20_000,
  })
  const from = process.env.MAIL_FROM
  // A dev or test deployment sends every mail to MAIL_REDIRECT_TO alone,
  // never to the members it was meant for.
  const redirect = process.env.MAIL_REDIRECT_TO
  const extras = {
    replyTo: mail.replyTo,
    // Only as the text/calendar alternative that clients turn into Yes and
    // No buttons; nodemailer's icalEvent also attaches it a second time.
    alternatives: mail.ics
      ? [
          {
            contentType: `text/calendar; charset=utf-8; method=${mail.icsMethod ?? "REQUEST"}`,
            content: mail.ics,
          },
        ]
      : undefined,
  }
  if (redirect) {
    const meant =
      mail.to.length + (mail.cc?.length ?? 0) + (mail.bcc?.length ?? 0)
    await transport.sendMail({
      from,
      to: redirect,
      subject: `[dev, ${meant} 位收件人] ${mail.subject}`,
      text: mail.text,
      html: mail.html,
      ...extras,
      // A reply to a redirected test mail must not reach the real sender.
      replyTo: redirect,
    })
    return
  }
  // A mail with only hidden recipients is addressed to the sender.
  await transport.sendMail({
    from,
    to: mail.to.length ? mail.to : from,
    cc: mail.cc,
    bcc: mail.bcc,
    subject: mail.subject,
    text: mail.text,
    html: mail.html,
    ...extras,
  })
}
