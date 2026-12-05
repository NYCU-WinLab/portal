import { expect, test } from "bun:test"

import {
  afterAttempt,
  classify,
  MAX_ATTEMPTS,
  retryDelay,
  stuckReport,
} from "@/lib/mail-outbox"

const MINUTE = 60_000

// Errors shaped the way nodemailer's SMTP connection builds them
// (_formatError in smtp-connection/index.js): a code, the server's reply
// appended to the message, its numeric code, and the SMTP command.
function smtpError(
  code: string,
  command: string | undefined,
  response?: string
) {
  const error = new Error(
    response ? `Command failed: ${response}` : "failed"
  ) as Error & {
    code: string
    command?: string
    response?: string
    responseCode?: number
  }
  error.code = code
  if (command) error.command = command
  if (response) {
    error.response = response
    error.responseCode = Number(response.slice(0, 3))
  }
  return error
}

test("retries wait 1, 5, 15 and 60 minutes", () => {
  expect([1, 2, 3, 4].map(retryDelay)).toEqual([
    1 * MINUTE,
    5 * MINUTE,
    15 * MINUTE,
    60 * MINUTE,
  ])
})

test("recipients refused at RCPT TO are the recipient's problem", () => {
  expect(
    classify(
      smtpError(
        "EENVELOPE",
        "RCPT TO",
        "550 5.1.1 <ab@gmail.com> account does not exist"
      )
    )
  ).toBe("recipient")
})

test("a deferral at RCPT TO is the server's, so it is retried", () => {
  // nodemailer reports a 4xx reply when one recipient was only deferred.
  expect(
    classify(smtpError("EENVELOPE", "RCPT TO", "450 4.2.1 try again later"))
  ).toBe("smtp")
  expect(
    classify(smtpError("EENVELOPE", "RCPT TO", "452 4.5.3 too many recipients"))
  ).toBe("smtp")
})

test("every other failure is the server's", () => {
  const cases = [
    // A refused sender: a wrong MAIL_FROM must not give up every mail.
    smtpError("EENVELOPE", "MAIL FROM", "553 5.7.1 sender not allowed"),
    smtpError("EENVELOPE", "DATA", "554 5.0.0 data refused"),
    // The API checks before anything is sent.
    smtpError("EENVELOPE", "API"),
    smtpError("ECONNECTION", "CONN"),
    smtpError("ETIMEDOUT", undefined),
    smtpError("EAUTH", "AUTH PLAIN", "535 5.7.8 bad credentials"),
    smtpError("EENVELOPE", "MAIL FROM", "421 4.7.0 try again later"),
    // Gmail's daily sending limit.
    smtpError("EMESSAGE", "DATA", "550 5.4.5 Daily user sending limit"),
    smtpError("EENVELOPE", "MAIL FROM", "550 5.4.5 Daily user sending limit"),
    smtpError("EENVELOPE", "RCPT TO", "550 5.4.5 Daily user sending limit"),
    new Error("plain"),
    "a string",
    null,
  ]
  for (const error of cases) expect(classify(error)).toBe("smtp")
})

const now = new Date("2026-12-05T08:00:00Z")
const mail = { attempts: 0, redactAfterSend: true }

test("a sent mail is stamped, never tried again and loses its secret", () => {
  expect(afterAttempt(mail, null, now)).toEqual({
    set: {
      sentAt: now,
      nextAttemptAt: null,
      attempts: 1,
      text: "",
      html: null,
    },
    outcome: "sent",
    errorClass: null,
    endRun: false,
  })
})

test("a server error on the third attempt waits 15 minutes and ends the run", () => {
  const error = smtpError(
    "ECONNECTION",
    "CONN",
    "421 4.7.0 <ab.cd@gmail.com> busy"
  )
  expect(afterAttempt({ ...mail, attempts: 2 }, error, now)).toEqual({
    set: {
      attempts: 3,
      lastError: "Command failed: 421 4.7.0 <ab***@gmail.com> busy",
      nextAttemptAt: new Date(now.getTime() + 15 * MINUTE),
    },
    outcome: "retry",
    errorClass: "smtp",
    endRun: true,
  })
})

test("a server error on the fifth attempt gives the mail up", () => {
  const error = smtpError("ECONNECTION", "CONN")
  expect(
    afterAttempt({ ...mail, attempts: MAX_ATTEMPTS - 1 }, error, now)
  ).toEqual({
    set: {
      attempts: MAX_ATTEMPTS,
      lastError: "failed",
      nextAttemptAt: null,
      text: "",
      html: null,
    },
    outcome: "given_up",
    errorClass: "smtp",
    endRun: true,
  })
})

test("a refused recipient gives the mail up at once and the run goes on", () => {
  const error = smtpError(
    "EENVELOPE",
    "RCPT TO",
    "550 5.1.1 <10abc@gmail.com> no such user"
  )
  expect(
    afterAttempt({ attempts: 0, redactAfterSend: false }, error, now)
  ).toEqual({
    set: {
      attempts: 1,
      lastError: "Command failed: 550 5.1.1 <10***@gmail.com> no such user",
      nextAttemptAt: null,
    },
    outcome: "given_up",
    errorClass: "recipient",
    endRun: false,
  })
})

test("a mail queued 16 minutes ago is reported stuck", () => {
  const oldest = new Date(now.getTime() - 16 * MINUTE)
  expect(stuckReport({ count: 3, oldest }, now, true)).toEqual({
    count: 3,
    oldestMinutes: 16,
    smtpConfigured: true,
  })
})

test("a mail queued 14 minutes ago is not stuck yet", () => {
  const oldest = new Date(now.getTime() - 14 * MINUTE)
  expect(stuckReport({ count: 1, oldest }, now, true)).toBeNull()
})

test("nothing queued is nothing to report", () => {
  expect(stuckReport({ count: 0, oldest: null }, now, false)).toBeNull()
})

test("the report says when SMTP is not configured", () => {
  const oldest = new Date(now.getTime() - 20 * MINUTE)
  expect(stuckReport({ count: 1, oldest }, now, false)).toEqual({
    count: 1,
    oldestMinutes: 20,
    smtpConfigured: false,
  })
})
