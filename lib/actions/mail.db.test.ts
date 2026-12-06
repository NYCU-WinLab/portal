import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  mock,
  test,
} from "bun:test"
import { readFile } from "node:fs/promises"
import { randomBytes } from "node:crypto"

// Runs against a real, migrated and otherwise EMPTY Postgres named by
// MAIL_TEST_DATABASE_URL and is skipped without one. The sender acts on
// every due row in mail_outbox, so it refuses to run on a database that
// already holds mail. Run it on its own:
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
const {
  checkStuck,
  endSenderPause,
  resetSenderPause,
  senderPause,
  sendQueued,
} = await import("@/lib/actions/mail")
const { listMailOutbox } = await import("@/lib/actions/mail-outbox")

// An error shaped the way nodemailer's _formatError builds it.
function smtpError(
  code: string,
  command: string,
  response: string,
  message = "Command failed"
) {
  return Object.assign(new Error(`${message}: ${response}`), {
    code,
    command,
    response,
    responseCode: Number(response.slice(0, 3)),
  })
}

// Every recipient refused at RCPT TO, each with its own reply, the way
// nodemailer's _actionRCPT reports it.
function allRefused(...replies: string[]) {
  const rejectedErrors = replies.map((reply) =>
    smtpError("EENVELOPE", "RCPT TO", reply, "Recipient command failed")
  )
  const deferred = rejectedErrors.find((error) => error.responseCode < 500)
  return Object.assign(
    smtpError(
      "EENVELOPE",
      "RCPT TO",
      deferred?.response ?? replies.at(-1)!,
      "Can't send mail - all recipients were rejected"
    ),
    { rejectedErrors }
  )
}

// A queued mail, `ago` minutes old and due since then.
async function queue(
  name: string,
  {
    ago = 1,
    attempts = 0,
    redact = false,
    to = ["student.one@example.test"],
    bcc = [] as string[],
    sent = false,
    nextAttempt = true,
    // When the mail is next due, in minutes from now (negative: overdue);
    // defaults to its creation time, as a fresh mail is.
    dueIn = undefined as number | undefined,
  } = {}
) {
  const subject = `${TAG} ${name}`
  const due = dueIn ?? -ago
  await db.execute(sql`
    insert into mail_outbox
      (kind, "to", bcc, subject, text, html, attempts, redact_after_send,
       created_at, next_attempt_at, sent_at)
    values
      ('invitation', ${sql.param(to)}::text[], ${sql.param(bcc)}::text[], ${subject},
       'secret link', '<p>secret link</p>', ${attempts}, ${redact},
       now() - make_interval(mins => ${ago}),
       case when ${nextAttempt} then now() + make_interval(mins => ${due}) end,
       case when ${sent} then now() end)`)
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

const minutesUntil = (date: Date | null) =>
  date ? (date.getTime() - Date.now()) / 60_000 : null

beforeAll(async () => {
  if (!url) return
  const { rows } = await db.execute(
    sql`select count(*)::int as n from mail_outbox`
  )
  if ((rows[0] as { n: number }).n !== 0)
    throw new Error(
      "mail_outbox is not empty: point MAIL_TEST_DATABASE_URL at a throwaway database"
    )
})

beforeEach(() => {
  attempted.length = 0
  failures.clear()
  logs.length = 0
  configured = true
  resetSenderPause()
})

afterEach(async () => {
  if (!url) return
  await db.execute(
    sql`delete from mail_outbox where subject like ${`${TAG} %`}`
  )
})

afterAll(async () => {
  if (!url) return
  resetSenderPause()
  await db.$client.end()
})

test.skipIf(!url)(
  "a server error charges no mail and pauses the whole sender",
  async () => {
    const held = await queue("held", { ago: 3 })
    const behind = await queue("behind", { ago: 2 })
    failures.set(
      held,
      smtpError(
        "ECONNECTION",
        "CONN",
        "421 4.7.0 student.one@example.test busy"
      )
    )
    const before = await row(held)
    await sendQueued()
    // The run ended at the held mail; the one behind it was not tried.
    expect(attempted).toEqual([held])
    const after = await row(held)
    expect(after.attempts).toBe(0)
    expect(after.sent_at).toBeNull()
    expect(after.next_attempt_at).toEqual(before.next_attempt_at)
    expect(after.last_error).toBe(
      "Command failed: 421 4.7.0 st***@example.test busy"
    )
    expect(senderPause()).toMatchObject({ failures: 1, limit: false })
    const wait = minutesUntil(senderPause().until)!
    expect(wait).toBeGreaterThan(0.9)
    expect(wait).toBeLessThanOrEqual(1)
    expect(
      logs.find((log) => log.attributes["mail.attempt"] === 1)?.attributes
    ).toMatchObject({
      "smtp.code": "ECONNECTION",
      "mail.error_class": "server",
    })
    expect(logs.some((log) => log.message === "mail given up")).toBe(false)

    // Paused: a mutation's or the timer's run sends nothing.
    await sendQueued()
    expect(attempted).toEqual([held])

    // Once the pause is over, the held mail goes first and the rest follow,
    // and a sent mail ends the pause.
    resetSenderPause()
    failures.clear()
    await sendQueued()
    expect(attempted).toEqual([held, held, behind])
    expect((await row(held)).attempts).toBe(1)
    expect(senderPause().until).toBeNull()
  }
)

test.skipIf(!url)(
  "the mail's own recipients are masked where the pattern misses them",
  async () => {
    const odd = '"john smith"@example.com'
    const subject = await queue("odd-recipient", { to: [odd] })
    failures.set(
      subject,
      smtpError(
        "EENVELOPE",
        "RCPT TO",
        `550 5.1.1 <${odd}> no such user`,
        "Recipient command failed"
      )
    )
    await sendQueued()
    expect((await row(subject)).last_error).toBe(
      'Recipient command failed: 550 5.1.1 <"j***@example.com> no such user'
    )
    for (const log of logs) expect(log.message).not.toContain("john smith")
    expect(senderPause().lastError ?? "").not.toContain("john smith")
  }
)

const unknown = () =>
  smtpError(
    "EMESSAGE",
    "DATA",
    "554 5.0.0 Transaction failed",
    "Message failed"
  )

test.skipIf(!url)(
  "an unknown server error is charged to its mail when the next mail sends",
  async () => {
    const own = await queue("own", { ago: 3 })
    const next = await queue("own-next", { ago: 2 })
    failures.set(own, unknown())
    await sendQueued()
    expect(attempted).toEqual([own, next])
    const charged = await row(own)
    expect(charged.attempts).toBe(1)
    expect(charged.wait_seconds).toBeGreaterThan(50)
    expect(charged.wait_seconds).toBeLessThanOrEqual(60)
    expect(charged.last_error).toBe(
      "Message failed: 554 5.0.0 Transaction failed"
    )
    expect((await row(next)).sent_at).not.toBeNull()
    expect(senderPause().until).toBeNull()
  }
)

test.skipIf(!url)(
  "an unknown server error pauses when the next mail fails too",
  async () => {
    const first = await queue("both-1", { ago: 3 })
    const second = await queue("both-2", { ago: 2 })
    const third = await queue("both-3", { ago: 1 })
    failures.set(first, unknown())
    failures.set(second, unknown())
    await sendQueued()
    expect(attempted).toEqual([first, second])
    expect((await row(first)).attempts).toBe(0)
    expect((await row(second)).attempts).toBe(0)
    expect((await row(third)).sent_at).toBeNull()
    expect(senderPause()).toMatchObject({ failures: 1 })
    expect(senderPause().until).not.toBeNull()
  }
)

test.skipIf(!url)(
  "an unknown server error with no other due mail pauses",
  async () => {
    const alone = await queue("alone")
    failures.set(alone, unknown())
    await sendQueued()
    expect(attempted).toEqual([alone])
    expect((await row(alone)).attempts).toBe(0)
    expect(senderPause().until).not.toBeNull()
  }
)

// One run after the sender's pause, with the mail due again as if its
// backoff had passed; the pause's count and the lone-suspect streak stay.
async function runAgain(subject: string) {
  endSenderPause()
  await db.execute(sql`
    update mail_outbox set next_attempt_at = now() - interval '1 minute'
    where subject = ${subject} and next_attempt_at is not null`)
  attempted.length = 0
  await sendQueued()
}

test.skipIf(!url)(
  "a lone mail with an unknown server error is charged after three lone pauses and given up",
  async () => {
    const alone = await queue("lone", { redact: true })
    failures.set(alone, unknown())
    const attempts: number[] = []
    for (let run = 1; run <= 8; run++) {
      await runAgain(alone)
      expect(attempted).toEqual([alone])
      // Uncharged, the sender pauses; once charged the mail waits out its
      // own backoff instead, so the sender does not pause, and keeps the
      // count of the pauses before.
      if (run <= 3) expect(senderPause().until).not.toBeNull()
      else expect(senderPause()).toMatchObject({ until: null, failures: 3 })
      attempts.push((await row(alone)).attempts)
    }
    expect(attempts).toEqual([0, 0, 0, 1, 2, 3, 4, 5])
    expect(await row(alone)).toMatchObject({
      next_attempt_at: null,
      sent_at: null,
      text: "",
      html: null,
    })
    expect(
      logs.find((log) => log.message === "mail given up")?.attributes
    ).toMatchObject({ "mail.attempts": 5, "mail.error_class": "transient" })
  }
)

test.skipIf(!url)(
  "after a lone mail is charged, a new mail goes out on the next run",
  async () => {
    const alone = await queue("lone-then-good")
    failures.set(alone, unknown())
    for (let run = 1; run <= 4; run++) await runAgain(alone)
    expect((await row(alone)).attempts).toBe(1)

    // No endSenderPause: the charge left the sender ready, and the charged
    // mail is in its own backoff, so only the new mail is tried.
    const good = await queue("lone-then-good-2")
    attempted.length = 0
    await sendQueued()
    expect(attempted).toEqual([good])
    expect((await row(good)).sent_at).not.toBeNull()
    expect(senderPause()).toEqual({
      failures: 0,
      until: null,
      lastError: null,
      limit: false,
    })

    // The send ended the lone count: the next lone failure pauses uncharged.
    await runAgain(alone)
    expect(attempted).toEqual([alone])
    expect((await row(alone)).attempts).toBe(1)
    expect(senderPause().until).not.toBeNull()
  }
)

test.skipIf(!url)(
  "after a lone mail is charged, a new mail's server error pauses and charges neither",
  async () => {
    const alone = await queue("lone-then-bad")
    failures.set(alone, unknown())
    for (let run = 1; run <= 4; run++) await runAgain(alone)
    expect((await row(alone)).attempts).toBe(1)
    expect(senderPause().until).toBeNull()

    // The error was the server's after all: a new mail fails the same way
    // in the run where the charged mail is due again.
    const bad = await queue("lone-then-bad-2", { ago: 2 })
    failures.set(bad, unknown())
    await db.execute(sql`
      update mail_outbox set next_attempt_at = now() - interval '1 minute'
      where subject = ${alone}`)
    attempted.length = 0
    await sendQueued()
    expect(attempted.toSorted()).toEqual([alone, bad].sort())
    expect((await row(alone)).attempts).toBe(1)
    expect((await row(bad)).attempts).toBe(0)
    expect(senderPause()).toMatchObject({ failures: 4 })
    expect(senderPause().until).not.toBeNull()

    // The second failure ended the lone count too.
    await db.execute(sql`delete from mail_outbox where subject = ${bad}`)
    await runAgain(alone)
    expect(attempted).toEqual([alone])
    expect((await row(alone)).attempts).toBe(1)
    expect(senderPause().until).not.toBeNull()
  }
)

test.skipIf(!url)(
  "a lone mail with an account-wide error is never charged",
  async () => {
    const auth = await queue("lone-auth")
    failures.set(
      auth,
      smtpError(
        "EAUTH",
        "AUTH PLAIN",
        "535 5.7.8 Username and Password not accepted. - gsmtp",
        "Invalid login"
      )
    )
    for (let run = 1; run <= 8; run++) {
      await runAgain(auth)
      expect(attempted).toEqual([auth])
      expect((await row(auth)).attempts).toBe(0)
    }
    await db.execute(sql`delete from mail_outbox where subject = ${auth}`)

    const policy = await queue("lone-policy")
    failures.set(
      policy,
      allRefused("550 5.7.1 <student.one@example.test> relay denied")
    )
    for (let run = 1; run <= 8; run++) {
      await runAgain(policy)
      expect(attempted).toEqual([policy])
      expect((await row(policy)).attempts).toBe(0)
    }
    expect(logs.some((log) => log.message === "mail given up")).toBe(false)
  }
)

test.skipIf(!url)(
  "a second mail's server error starts the lone count over",
  async () => {
    const alone = await queue("lone-reset", { ago: 3 })
    failures.set(alone, unknown())
    for (let run = 1; run <= 3; run++) await runAgain(alone)
    expect((await row(alone)).attempts).toBe(0)

    // Another mail fails too: evidence of an outage, so nothing is charged
    // and the count starts over.
    const second = await queue("lone-reset-2", { ago: 2 })
    failures.set(second, unknown())
    await runAgain(alone)
    expect(attempted.toSorted()).toEqual([alone, second].sort())
    expect((await row(alone)).attempts).toBe(0)
    expect((await row(second)).attempts).toBe(0)
    await db.execute(sql`delete from mail_outbox where subject = ${second}`)

    const attempts: number[] = []
    for (let run = 1; run <= 4; run++) {
      await runAgain(alone)
      attempts.push((await row(alone)).attempts)
    }
    expect(attempts).toEqual([0, 0, 0, 1])
  }
)

test.skipIf(!url)(
  "a mail that keeps failing while others send is given up, never blocking them",
  async () => {
    const stuck = await queue("keeps-failing", { ago: 30, redact: true })
    failures.set(stuck, unknown())
    for (let run = 1; run <= 5; run++) {
      // Due again, as if its backoff had passed, with a fresh mail behind.
      await db.execute(sql`
        update mail_outbox set next_attempt_at = now() - interval '20 minutes'
        where subject = ${stuck} and next_attempt_at is not null`)
      const behind = await queue(`behind-${run}`, { ago: 10 })
      attempted.length = 0
      await sendQueued()
      expect(attempted).toEqual([stuck, behind])
      expect((await row(behind)).sent_at).not.toBeNull()
      expect((await row(stuck)).attempts).toBe(run)
    }
    expect(await row(stuck)).toMatchObject({
      attempts: 5,
      next_attempt_at: null,
      sent_at: null,
      text: "",
      html: null,
    })
    expect(
      logs.find((log) => log.message === "mail given up")?.attributes
    ).toMatchObject({ "mail.attempts": 5, "mail.error_class": "transient" })

    // Given up: the next run only sends the mail behind it.
    const last = await queue("behind-last")
    attempted.length = 0
    await sendQueued()
    expect(attempted).toEqual([last])
    expect(senderPause().until).toBeNull()
  }
)

test.skipIf(!url)(
  "a sending limit pauses an hour, and the stuck alert says so",
  async () => {
    const held = await queue("limited", { ago: 20 })
    failures.set(
      held,
      smtpError(
        "EENVELOPE",
        "MAIL FROM",
        "550 5.4.5 Daily user sending limit exceeded. - gsmtp"
      )
    )
    await sendQueued()
    expect((await row(held)).attempts).toBe(0)
    expect(senderPause().limit).toBe(true)
    const wait = minutesUntil(senderPause().until)!
    expect(wait).toBeGreaterThan(59.9)
    expect(wait).toBeLessThanOrEqual(60)

    logs.length = 0
    await checkStuck()
    expect(logs).toHaveLength(1)
    expect(logs[0].message).toBe("mail stuck in outbox")
    expect(logs[0].attributes).toMatchObject({
      "mail.queued": 1,
      "smtp.configured": true,
      "mail.sender_error":
        "Command failed: 550 5.4.5 Daily user sending limit exceeded. - gsmtp",
      "mail.sending_limit": true,
      "mail.paused_until": senderPause().until!.toISOString(),
    })
  }
)

test.skipIf(!url)(
  "a missing recipient gives up only that mail and the next still goes out",
  async () => {
    const refused = await queue("refused", { ago: 3, redact: true })
    const next = await queue("next", { ago: 2 })
    failures.set(
      refused,
      allRefused(
        "550-5.1.1 The email account that you tried to reach does not exist.\n550 5.1.1  https://support.google.com/mail/?p=NoSuchUser - gsmtp"
      )
    )
    await sendQueued()
    expect(attempted).toEqual([refused, next])
    const given = await row(refused)
    expect(given).toMatchObject({
      attempts: 1,
      next_attempt_at: null,
      sent_at: null,
      text: "",
      html: null,
    })
    const sent = await row(next)
    expect(sent.sent_at).not.toBeNull()
    expect(sent.next_attempt_at).toBeNull()
    expect(senderPause().until).toBeNull()
    expect(
      logs.find((log) => log.message === "mail given up")?.attributes
    ).toMatchObject({ "mail.attempts": 1, "mail.error_class": "recipient" })
  }
)

test.skipIf(!url)(
  "a busy recipient backs off that mail and the run goes on",
  async () => {
    const busy = await queue("busy", { ago: 3 })
    const next = await queue("after-busy", { ago: 2 })
    failures.set(
      busy,
      allRefused(
        "450 4.2.1 The user you are trying to contact is receiving mail too quickly. - gsmtp"
      )
    )
    await sendQueued()
    expect(attempted).toEqual([busy, next])
    const after = await row(busy)
    expect(after.attempts).toBe(1)
    // retryDelay(1) is one minute from the database's now().
    expect(after.wait_seconds).toBeGreaterThan(50)
    expect(after.wait_seconds).toBeLessThanOrEqual(60)
    expect((await row(next)).sent_at).not.toBeNull()

    // Not due again yet: a second run leaves it.
    await sendQueued()
    expect(attempted).toEqual([busy, next])
  }
)

test.skipIf(!url)(
  "a busy recipient on the fifth attempt is given up, logged and blanked",
  async () => {
    const subject = await queue("last", { attempts: 4, redact: true })
    failures.set(
      subject,
      allRefused(
        "452 4.2.2 The recipient's inbox is out of storage space. - gsmtp"
      )
    )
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
      "mail.error_class": "transient",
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
      "mail.sending_limit": false,
    })
    expect(logs[0].attributes["mail.paused_until"]).toBeUndefined()
    expect(logs[0].attributes["mail.overdue_minutes"]).toBeGreaterThanOrEqual(
      20
    )
    // Without SMTP the sender sends nothing.
    await sendQueued()
    expect(attempted).toEqual([])
  }
)

test.skipIf(!url)(
  "the stuck alert counts only due mail, from when it fell due",
  async () => {
    configured = false
    // Old mail waiting out a backoff, and old mail due only a little
    // while: neither is stuck.
    await queue("backing-off", { ago: 90, attempts: 3, dueIn: 10 })
    await queue("just-due", { ago: 90, attempts: 4, dueIn: -5 })
    await checkStuck()
    expect(logs).toEqual([])

    // Due 20 minutes ago and never sent: stuck.
    await queue("overdue", { ago: 90, attempts: 2, dueIn: -20 })
    await checkStuck()
    expect(logs).toHaveLength(1)
    expect(logs[0].attributes).toMatchObject({ "mail.queued": 2 })
    const overdue = logs[0].attributes["mail.overdue_minutes"] as number
    expect(overdue).toBeGreaterThanOrEqual(20)
    expect(overdue).toBeLessThan(30)
  }
)

const actor = { userId: "u1", via: "web" as const }
// The action's own run, past runAction's admin check (mail-outbox.test.ts
// covers that), with its input parsed as runAction parses it.
const list = (input: Record<string, unknown>) =>
  listMailOutbox.run(actor, listMailOutbox.input.parse(input))
const subjects = (result: Awaited<ReturnType<typeof list>>) =>
  result.mails.map((mail) => mail.subject).sort()

test.skipIf(!url)("the status filter returns only its own rows", async () => {
  configured = false
  const queued = await queue("s-queued")
  const retrying = await queue("s-retrying", { attempts: 2 })
  const sent = await queue("s-sent", { attempts: 1, sent: true })
  const gaveUp = await queue("s-gave-up", { attempts: 1, nextAttempt: false })
  // Given up by an older image: at the limit, still with a next attempt.
  const oldImage = await queue("s-old-image", { attempts: 5 })

  expect(subjects(await list({ status: "queued" }))).toEqual(
    [queued, retrying].sort()
  )
  expect(subjects(await list({ status: "sent" }))).toEqual([sent])
  expect(subjects(await list({ status: "failed" }))).toEqual(
    [gaveUp, oldImage].sort()
  )
  const all = await list({})
  expect(all.mails).toHaveLength(5)
  expect(
    Object.fromEntries(all.mails.map((m) => [m.subject, m.status]))
  ).toEqual({
    [queued]: "queued",
    [retrying]: "queued",
    [sent]: "sent",
    [gaveUp]: "failed",
    [oldImage]: "failed",
  })
})

test.skipIf(!url)(
  "the recipient filter matches to and bcc, in any case",
  async () => {
    configured = false
    const direct = await queue("r-to", { to: ["Ada.Lovelace@Example.test"] })
    const hidden = await queue("r-bcc", {
      to: [],
      bcc: ["someone@example.test", "ada.lovelace@example.test"],
    })
    await queue("r-other", { to: ["grace@example.test"] })

    const found = await list({ recipient: "ADA.LOVELACE@example.test" })
    expect(subjects(found)).toEqual([direct, hidden].sort())
    const bccRow = found.mails.find((mail) => mail.subject === hidden)!
    expect(bccRow.to).toEqual([])
    expect(bccRow.bccCount).toBe(2)
    expect(found.mails.find((mail) => mail.subject === direct)!.to).toEqual([
      "Ad***@Example.test",
    ])
    expect((await list({ recipient: "nobody@example.test" })).mails).toEqual([])
  }
)

test.skipIf(!url)(
  "the migration's backfill stops sent and given-up mail",
  async () => {
    configured = false
    const migration = await readFile(
      new URL("../../drizzle/0081_past_leo.sql", import.meta.url),
      "utf8"
    )
    const backfill = migration
      .split("--> statement-breakpoint")
      .map((statement) => statement.trim())
      .find((statement) => statement.startsWith("UPDATE"))!
    expect(backfill).toContain("next_attempt_at")

    // Rows as they stood before the migration: every one has a next
    // attempt time, the column's default.
    const sent = await queue("m-sent", { attempts: 1, sent: true })
    const gaveUp = await queue("m-gave-up", { attempts: 5 })
    const pending = await queue("m-pending", { attempts: 2 })
    await db.execute(sql.raw(backfill))
    expect((await row(sent)).next_attempt_at).toBeNull()
    expect((await row(gaveUp)).next_attempt_at).toBeNull()
    expect((await row(pending)).next_attempt_at).not.toBeNull()
  }
)
