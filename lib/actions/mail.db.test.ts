import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test"
import { randomBytes } from "node:crypto"

// Runs against a real, migrated and otherwise EMPTY Postgres named by
// MAIL_TEST_DATABASE_URL and is skipped without one. The sender acts on
// every due row in mail_outbox, so never point it at a database whose mail
// matters. Run it on its own:
//   MAIL_TEST_DATABASE_URL=… bun test lib/actions/mail.db.test.ts
// SMTP and the error log are stubbed; spans stay real (no exporter, so
// they go nowhere).
const url = process.env.MAIL_TEST_DATABASE_URL
const TAG = `mailtest-${randomBytes(3).toString("hex")}`

type Logged = { message: string; attributes: Record<string, unknown> }
const attempted: string[] = []
const failures = new Map<string, unknown>()
const logs: Logged[] = []
let configured = true

if (url) {
  process.env.DATABASE_URL = url
  // Only with a database: a module mock would otherwise leak into the
  // other test files bun runs in the same process.
  const mail = await import("@/lib/mail")
  mock.module("@/lib/mail", () => ({
    ...mail,
    mailConfigured: () => configured,
    sendMail: async ({ subject }: { subject: string }) => {
      attempted.push(subject)
      const error = failures.get(subject)
      if (error) throw error
    },
  }))
  const otel = await import("@/lib/otel")
  mock.module("@/lib/otel", () => ({
    ...otel,
    emitErrorLog: (error: unknown, attributes: Record<string, unknown>) => {
      logs.push({
        message: error instanceof Error ? error.message : String(error),
        attributes,
      })
    },
  }))
}

const { db } = await import("@/lib/db")
const { sql } = await import("drizzle-orm")
const { checkStuck, sendQueued } = await import("@/lib/actions/mail")

function smtpError(code: string, command: string, response: string) {
  return Object.assign(new Error(`Command failed: ${response}`), {
    code,
    command,
    response,
    responseCode: Number(response.slice(0, 3)),
  })
}

// A queued mail, `ago` minutes old and due since then.
async function queue(
  name: string,
  { ago = 1, attempts = 0, redact = false } = {}
) {
  const subject = `${TAG} ${name}`
  await db.execute(sql`
    insert into mail_outbox
      (kind, "to", subject, text, html, attempts, redact_after_send,
       created_at, next_attempt_at)
    values
      ('invitation', array['student.one@example.test'], ${subject},
       'secret link', '<p>secret link</p>', ${attempts}, ${redact},
       now() - make_interval(mins => ${ago}),
       now() - make_interval(mins => ${ago}))`)
  return subject
}

type Row = {
  attempts: number
  sent_at: Date | null
  next_attempt_at: Date | null
  last_error: string | null
  text: string
  html: string | null
  wait_seconds: number | null
}

async function row(subject: string) {
  const { rows } = await db.execute(sql`
    select attempts, sent_at, next_attempt_at, last_error, text, html,
      extract(epoch from next_attempt_at - now())::float8 as wait_seconds
    from mail_outbox where subject = ${subject}`)
  return rows[0] as Row
}

beforeEach(() => {
  attempted.length = 0
  failures.clear()
  logs.length = 0
  configured = true
})

afterEach(async () => {
  if (!url) return
  await db.execute(
    sql`delete from mail_outbox where subject like ${`${TAG} %`}`
  )
})

afterAll(async () => {
  if (!url) return
  await db.$client.end()
})

test.skipIf(!url)(
  "a server error waits for its retry time, and a second run leaves it",
  async () => {
    const subject = await queue("smtp")
    failures.set(
      subject,
      smtpError(
        "ECONNECTION",
        "CONN",
        "421 4.7.0 student.one@example.test busy"
      )
    )
    await sendQueued()
    const after = await row(subject)
    expect(after.attempts).toBe(1)
    expect(after.sent_at).toBeNull()
    // retryDelay(1) is one minute from the database's now().
    expect(after.wait_seconds).toBeGreaterThan(50)
    expect(after.wait_seconds).toBeLessThanOrEqual(60)
    expect(after.last_error).toBe(
      "Command failed: 421 4.7.0 st***@example.test busy"
    )
    const attemptLog = logs.find((log) => log.attributes["mail.attempt"] === 1)
    expect(attemptLog?.message).toBe(
      "Command failed: 421 4.7.0 st***@example.test busy"
    )
    expect(attemptLog?.attributes["smtp.code"]).toBe("ECONNECTION")
    expect(logs.some((log) => log.message === "mail given up")).toBe(false)

    await sendQueued()
    expect(attempted).toEqual([subject])
    expect((await row(subject)).attempts).toBe(1)
  }
)

test.skipIf(!url)(
  "a refused recipient is given up and the next mail still goes out",
  async () => {
    const refused = await queue("refused", { ago: 3 })
    const next = await queue("next", { ago: 2 })
    failures.set(
      refused,
      smtpError("EENVELOPE", "RCPT TO", "550 5.1.1 no such user")
    )
    await sendQueued()
    expect(attempted).toEqual([refused, next])
    const given = await row(refused)
    expect(given.attempts).toBe(1)
    expect(given.next_attempt_at).toBeNull()
    expect(given.sent_at).toBeNull()
    const sent = await row(next)
    expect(sent.sent_at).not.toBeNull()
    expect(sent.next_attempt_at).toBeNull()
    expect(
      logs.find((log) => log.message === "mail given up")?.attributes
    ).toMatchObject({ "mail.attempts": 1, "mail.error_class": "recipient" })
  }
)

test.skipIf(!url)(
  "the fifth failure gives the mail up, logs it and blanks its secret",
  async () => {
    const subject = await queue("last", { attempts: 4, redact: true })
    failures.set(subject, smtpError("ECONNECTION", "CONN", "421 4.7.0 busy"))
    await sendQueued()
    const given = await row(subject)
    expect(given).toMatchObject({
      attempts: 5,
      next_attempt_at: null,
      sent_at: null,
      text: "",
      html: null,
    })
    expect(
      logs.find((log) => log.message === "mail given up")?.attributes
    ).toMatchObject({
      "mail.kind": "invitation",
      "mail.attempts": 5,
      "mail.error_class": "smtp",
    })
  }
)

test.skipIf(!url)(
  "mail queued 20 minutes without SMTP is reported stuck",
  async () => {
    configured = false
    await queue("young", { ago: 10 })
    await checkStuck()
    expect(logs).toEqual([])

    await queue("old", { ago: 20 })
    await checkStuck()
    expect(logs).toHaveLength(1)
    expect(logs[0].message).toBe("mail stuck in outbox")
    expect(logs[0].attributes).toMatchObject({
      "mail.queued": 2,
      "smtp.configured": false,
    })
    expect(logs[0].attributes["mail.oldest_minutes"]).toBeGreaterThanOrEqual(20)
    // Without SMTP the sender sends nothing.
    await sendQueued()
    expect(attempted).toEqual([])
  }
)
