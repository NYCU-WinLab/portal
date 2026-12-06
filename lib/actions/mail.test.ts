import { describe, expect, test } from "bun:test"

import {
  accountWide,
  afterAttempt,
  afterLoneSuspect,
  classify,
  enhancedStatus,
  isSendingLimit,
  LONE_SUSPECT_LIMIT,
  loneSuspectAfter,
  MAX_ATTEMPTS,
  pauseAfter,
  retryDelay,
  SENDER_READY,
  senderPaused,
  stuckReport,
  type LoneSuspect,
} from "@/lib/mail-outbox"

const MINUTE = 60_000

type SmtpError = Error & {
  code: string
  command?: string
  response?: string
  responseCode?: number
  recipient?: string
  rejected?: string[]
  rejectedErrors?: SmtpError[]
}

// An error built the way nodemailer's _formatError builds it
// (smtp-connection/index.js): the code, the server's whole reply appended
// to the message and kept as `response`, its leading number as
// `responseCode`, and the SMTP command.
function smtpError(
  code: string,
  command: string | undefined,
  response?: string,
  message = "Command failed"
) {
  const error = new Error(
    response ? `${message}: ${response}` : message
  ) as SmtpError
  error.code = code
  if (response) {
    error.response = response
    const leading = Number(response.match(/^\d+/)?.[0])
    if (leading) error.responseCode = leading
  }
  if (command) error.command = command
  return error
}

// Every recipient refused at RCPT TO, as _actionRCPT reports it: one error
// per recipient in rejectedErrors, and on top the first deferred (4xx)
// reply when there is one, otherwise the last reply.
function allRefused(...replies: string[]) {
  const rejectedErrors = replies.map((reply, i) => {
    const error = smtpError(
      "EENVELOPE",
      "RCPT TO",
      reply,
      "Recipient command failed"
    )
    error.recipient = `student${i}@gmail.com`
    return error
  })
  const deferred = rejectedErrors.find(
    (error) => error.responseCode && error.responseCode < 500
  )
  const error = smtpError(
    "EENVELOPE",
    "RCPT TO",
    deferred?.response ?? replies.at(-1),
    "Can't send mail - all recipients were rejected"
  )
  error.rejected = rejectedErrors.map((e) => e.recipient!)
  error.rejectedErrors = rejectedErrors
  return error
}

// Google's replies, as smtp.gmail.com sends them.
const google = {
  noSuchUser: [
    "550-5.1.1 The email account that you tried to reach does not exist. Please try",
    "550-5.1.1 double-checking the recipient's email address for typos or",
    "550-5.1.1 unnecessary spaces. For more information, go to",
    "550 5.1.1  https://support.google.com/mail/?p=NoSuchUser a1-20020a17 - gsmtp",
  ].join("\n"),
  badAddress:
    "553 5.1.3 The recipient address <ab@> is not a valid RFC 5321 address. https://support.google.com/a/answer/3221692 a1-20020a17 - gsmtp",
  sendingDenied:
    "550 5.7.0 Email sending denied, please contact your administrator. a1-20020a17 - gsmtp",
  policy:
    "550 5.7.1 The user or domain that you are sending to (or from) has a policy that prohibited the mail that you sent. a1-20020a17 - gsmtp",
  dailyLimit:
    "550 5.4.5 Daily user sending limit exceeded. For more information on Gmail sending limits go to https://support.google.com/a/answer/166852 a1-20020a17 - gsmtp",
  relayLimit:
    "550 5.7.1 Daily SMTP relay limit exceeded for user. a1-20020a17 - gsmtp",
  userLimit: "550 5.7.1 Daily user sending limit exceeded. a1-20020a17 - gsmtp",
  tooManyRecipients:
    "550 5.5.3 Too many recipients for this sender. a1-20020a17 - gsmtp",
  badCredentials: [
    "535-5.7.8 Username and Password not accepted. For more information, go to",
    "535 5.7.8  https://support.google.com/mail/?p=BadCredentials a1-20020a17 - gsmtp",
  ].join("\n"),
  tooLarge:
    "552 5.3.4 Your message exceeded Google's message size limits. https://support.google.com/mail/?p=MaxSizeError a1-20020a17 - gsmtp",
  malformed: "554 5.6.0 Mail message is malformed. Not accepted. - gsmtp",
  unsafeContent:
    "552 5.7.0 This message was blocked because its content presents a potential security issue. a1-20020a17 - gsmtp",
  tooQuickly:
    "450 4.2.1 The user you are trying to contact is receiving mail too quickly. Please resend your message at a later time. a1-20020a17 - gsmtp",
  outOfStorage:
    "452 4.2.2 The recipient's inbox is out of storage space. Please direct the recipient to https://support.google.com/mail/?p=OverQuotaTemp a1-20020a17 - gsmtp",
  tryLater: "421 4.7.0 Try again later, closing connection. - gsmtp",
  unsolicited:
    "421-4.7.28 Gmail has detected an unusual rate of unsolicited mail. To protect\n421 4.7.28 our users from spam, mail has been temporarily rate limited. - gsmtp",
  tooManyLogins:
    "454 4.7.0 Too many login attempts, please try again later. a1-20020a17 - gsmtp",
  tooManyRcptTemp: "452 4.5.3 Your message has too many recipients. - gsmtp",
  domainPolicySize:
    "452 4.5.3 Domain policy size per transaction exceeded, please try this recipient in a separate transaction - gsmtp",
}

test("retries wait 1, 5, 15 and 60 minutes", () => {
  expect([1, 2, 3, 4].map(retryDelay)).toEqual([
    1 * MINUTE,
    5 * MINUTE,
    15 * MINUTE,
    60 * MINUTE,
  ])
})

describe("enhancedStatus", () => {
  test("reads the code after the reply number", () => {
    expect(enhancedStatus(google.badAddress)).toBe("5.1.3")
    expect(enhancedStatus(google.tooQuickly)).toBe("4.2.1")
  })

  test("reads the first line of a multi-line reply", () => {
    expect(enhancedStatus(google.noSuchUser)).toBe("5.1.1")
    expect(enhancedStatus(google.unsolicited)).toBe("4.7.28")
  })

  test("is null for a reply without one, or no reply", () => {
    expect(enhancedStatus("550 Requested action not taken")).toBeNull()
    expect(enhancedStatus("550 5.1 almost")).toBeNull()
    expect(enhancedStatus("hello 5.1.1")).toBeNull()
    expect(enhancedStatus("550 4.1.1 class does not match")).toBeNull()
    expect(enhancedStatus(undefined)).toBeNull()
    expect(enhancedStatus(false)).toBeNull()
  })
})

describe("classify", () => {
  test("recipients that do not exist are the recipient's problem", () => {
    expect(classify(allRefused(google.noSuchUser))).toBe("recipient")
    expect(classify(allRefused(google.badAddress))).toBe("recipient")
    expect(classify(allRefused(google.noSuchUser, google.badAddress))).toBe(
      "recipient"
    )
  })

  test("a recipient refusal without rejectedErrors is not trusted", () => {
    expect(classify(smtpError("EENVELOPE", "RCPT TO", google.noSuchUser))).toBe(
      "server"
    )
    const empty = allRefused(google.noSuchUser)
    empty.rejectedErrors = []
    expect(classify(empty)).toBe("server")
  })

  test("a no-such-user code outside RCPT TO is not the recipient's", () => {
    // At MAIL FROM, 5.1.x is about the sender address.
    expect(
      classify(smtpError("EENVELOPE", "MAIL FROM", google.noSuchUser))
    ).toBe("server")
  })

  test("sender-side refusals at RCPT TO are the server's", () => {
    for (const reply of [
      google.sendingDenied,
      google.policy,
      google.dailyLimit,
      "550 5.1.7 Invalid sender mailbox - gsmtp",
      "550 5.1.8 Sender address rejected - gsmtp",
      "550 Requested action not taken",
    ])
      expect(classify(allRefused(reply))).toBe("server")
  })

  test("one sender-side refusal among bad recipients makes it the server's", () => {
    expect(classify(allRefused(google.noSuchUser, google.policy))).toBe(
      "server"
    )
    expect(classify(allRefused(google.policy, google.noSuchUser))).toBe(
      "server"
    )
  })

  test("a refused message is the message's problem, at any stage", () => {
    expect(
      classify(smtpError("EMESSAGE", "DATA", google.tooLarge, "Message failed"))
    ).toBe("message")
    expect(
      classify(
        smtpError("EMESSAGE", "DATA", google.malformed, "Message failed")
      )
    ).toBe("message")
    expect(
      classify(
        smtpError("EMESSAGE", "DATA", google.unsafeContent, "Message failed")
      )
    ).toBe("message")
    expect(
      classify(
        smtpError("EENVELOPE", "DATA", google.tooLarge, "Data command failed")
      )
    ).toBe("message")
    expect(classify(smtpError("EENVELOPE", "MAIL FROM", google.tooLarge))).toBe(
      "message"
    )
  })

  test("too many recipients refuses this envelope, not the account", () => {
    for (const reply of [
      google.tooManyRecipients,
      google.tooManyRcptTemp,
      google.domainPolicySize,
    ]) {
      expect(classify(allRefused(reply))).toBe("message")
      expect(classify(smtpError("EENVELOPE", "MAIL FROM", reply))).toBe(
        "message"
      )
    }
    // Recipients past the limit beside ones that do not exist.
    expect(
      classify(allRefused(google.noSuchUser, google.domainPolicySize))
    ).toBe("message")
  })

  test("nodemailer's own checks are this mail's bad data", () => {
    for (const message of [
      'Invalid recipient "ab@"',
      "No recipients defined",
      "Can't send mail - no recipients defined",
      "Invalid DSN bad notify",
    ])
      expect(classify(smtpError("EENVELOPE", "API", undefined, message))).toBe(
        "message"
      )
    // The sender is MAIL_FROM, the same for every mail.
    expect(
      classify(smtpError("EENVELOPE", "API", undefined, 'Invalid sender "a<b"'))
    ).toBe("server")
    // The same command with another code is not about the mail.
    expect(
      classify(smtpError("ECONNECTION", "API", undefined, "Connection closed"))
    ).toBe("server")
    expect(
      classify(smtpError("EAUTH", "API", undefined, "Missing credentials"))
    ).toBe("server")
  })

  test("550 5.7.0 is sending denied, not refused content", () => {
    expect(
      classify(
        smtpError("EMESSAGE", "DATA", google.sendingDenied, "Message failed")
      )
    ).toBe("server")
  })

  test("a recipient that is only busy or full is retried as transient", () => {
    expect(classify(allRefused(google.tooQuickly))).toBe("transient")
    expect(classify(allRefused(google.outOfStorage))).toBe("transient")
    // A deferred recipient among missing ones: the mail is tried again
    // (it cannot be split), and the missing ones are refused again.
    expect(classify(allRefused(google.noSuchUser, google.tooQuickly))).toBe(
      "transient"
    )
  })

  test("a deferral beside a sender-side refusal is the server's", () => {
    expect(classify(allRefused(google.tooQuickly, google.policy))).toBe(
      "server"
    )
  })

  test("everything else is the server's", () => {
    const cases = [
      smtpError("ECONNECTION", "CONN", undefined, "Connection closed"),
      smtpError("ETIMEDOUT", undefined, undefined, "Connection timeout"),
      smtpError("EAUTH", "AUTH PLAIN", google.badCredentials, "Invalid login"),
      smtpError("EAUTH", "AUTH PLAIN", google.tooManyLogins, "Invalid login"),
      smtpError("EENVELOPE", "MAIL FROM", google.tryLater),
      smtpError("EENVELOPE", "MAIL FROM", google.dailyLimit),
      smtpError("EMESSAGE", "DATA", google.dailyLimit, "Message failed"),
      smtpError("EMESSAGE", "DATA", google.unsolicited, "Message failed"),
      smtpError(
        "EMESSAGE",
        "DATA",
        "451 4.3.0 Mail server temporarily rejected message. - gsmtp"
      ),
      smtpError("EMESSAGE", "DATA", "554 Transaction failed"),
      new Error("plain"),
      "a string",
      null,
    ]
    for (const error of cases) expect(classify(error)).toBe("server")
  })
})

describe("isSendingLimit", () => {
  test("Gmail's sending limits", () => {
    expect(
      isSendingLimit(smtpError("EENVELOPE", "MAIL FROM", google.dailyLimit))
    ).toBe(true)
    expect(isSendingLimit(allRefused(google.dailyLimit))).toBe(true)
    expect(
      isSendingLimit(smtpError("EENVELOPE", "MAIL FROM", google.relayLimit))
    ).toBe(true)
    expect(
      isSendingLimit(smtpError("EMESSAGE", "DATA", google.userLimit))
    ).toBe(true)
    expect(
      isSendingLimit(
        smtpError("EMESSAGE", "DATA", google.unsolicited, "Message failed")
      )
    ).toBe(true)
    expect(
      isSendingLimit(
        smtpError("EAUTH", "AUTH PLAIN", google.tooManyLogins, "Invalid login")
      )
    ).toBe(true)
  })

  test("a limit on one refused recipient behind a deferral still counts", () => {
    // The top-level reply is the deferral; the limit is in rejectedErrors.
    expect(
      isSendingLimit(allRefused(google.dailyLimit, google.tooQuickly))
    ).toBe(true)
  })

  test("other server errors are not limits", () => {
    for (const error of [
      smtpError("ECONNECTION", "CONN", undefined, "Connection closed"),
      smtpError("EENVELOPE", "MAIL FROM", google.tryLater),
      smtpError("EENVELOPE", "MAIL FROM", google.policy),
      smtpError("EAUTH", "AUTH PLAIN", google.badCredentials),
      // 454 4.7.0 counts only as too many sign-ins, not any 4.7.0.
      smtpError(
        "EAUTH",
        "AUTH PLAIN",
        "454 4.7.0 Cannot authenticate due to temporary system problem"
      ),
      null,
    ])
      expect(isSendingLimit(error)).toBe(false)
  })
})

describe("accountWide", () => {
  test("a connection failure or timeout with no reply", () => {
    for (const code of ["ECONNECTION", "ETIMEDOUT", "ESOCKET", "EDNS", "ETLS"])
      expect(
        accountWide(smtpError(code, "CONN", undefined, "Connection closed"))
      ).toBe(true)
  })

  test("a session error, or nodemailer refusing MAIL_FROM", () => {
    expect(
      accountWide(smtpError("EPROTOCOL", "RSET", "500 bad", "Could not reset"))
    ).toBe(true)
    expect(
      accountWide(smtpError("EREQUIRETLS", "MAIL FROM", undefined, "no TLS"))
    ).toBe(true)
    expect(
      accountWide(
        smtpError("EENVELOPE", "API", undefined, 'Invalid sender "a<b"')
      )
    ).toBe(true)
  })

  test("a refused login", () => {
    expect(
      accountWide(
        smtpError("EAUTH", "AUTH PLAIN", google.badCredentials, "Invalid login")
      )
    ).toBe(true)
    expect(
      accountWide(smtpError("EAUTH", "API", undefined, "Missing credentials"))
    ).toBe(true)
  })

  test("a sending limit", () => {
    expect(
      accountWide(smtpError("EENVELOPE", "MAIL FROM", google.dailyLimit))
    ).toBe(true)
    expect(
      accountWide(
        smtpError("EMESSAGE", "DATA", google.unsolicited, "Message failed")
      )
    ).toBe(true)
  })

  test("a 421 or 454 reply", () => {
    expect(
      accountWide(smtpError("EENVELOPE", "MAIL FROM", google.tryLater))
    ).toBe(true)
    expect(
      accountWide(
        smtpError(
          "EAUTH",
          "AUTH PLAIN",
          "454 4.7.0 Cannot authenticate due to temporary system problem"
        )
      )
    ).toBe(true)
    expect(
      accountWide(smtpError("EMESSAGE", "DATA", "421 Service not available"))
    ).toBe(true)
  })

  test("a 5.7.x policy or relay refusal, also among refused recipients", () => {
    expect(
      accountWide(
        smtpError("EMESSAGE", "DATA", google.sendingDenied, "Message failed")
      )
    ).toBe(true)
    expect(accountWide(allRefused(google.policy))).toBe(true)
    expect(accountWide(allRefused(google.noSuchUser, google.policy))).toBe(true)
    expect(
      accountWide(
        smtpError("EENVELOPE", "MAIL FROM", "550 5.7.1 Relaying denied - gsmtp")
      )
    ).toBe(true)
  })

  test("anything else might be the mail's own", () => {
    for (const error of [
      smtpError("EMESSAGE", "DATA", "554 5.0.0 Transaction failed"),
      smtpError("EMESSAGE", "DATA", "554 Transaction failed"),
      smtpError("EENVELOPE", "MAIL FROM", "550 5.1.7 Invalid sender mailbox"),
      smtpError(
        "EMESSAGE",
        "DATA",
        "451 4.3.0 Mail server temporarily rejected message. - gsmtp"
      ),
      allRefused("550 Requested action not taken"),
      // A connection error that carries a reply is judged by the reply.
      smtpError("ECONNECTION", "CONN", "554 5.0.0 no"),
      smtpError("ESTREAM", "API", undefined, "stream failed"),
      smtpError("EENVELOPE", "API", undefined, 'Invalid recipient "a<b"'),
      new Error("plain"),
      "a string",
      null,
    ])
      expect(accountWide(error)).toBe(false)
  })
})

describe("the sender's pause", () => {
  const now = new Date("2026-12-05T08:00:00Z")
  const busy = smtpError("ECONNECTION", "CONN", google.tryLater)

  test("backs off 1, 5, 15 and 60 minutes on server errors in a row", () => {
    let state = SENDER_READY
    const waits: number[] = []
    for (let i = 0; i < 6; i++) {
      state = pauseAfter(state, busy, now)
      waits.push((state.until!.getTime() - now.getTime()) / MINUTE)
    }
    expect(waits).toEqual([1, 5, 15, 60, 60, 60])
    expect(state.failures).toBe(6)
    expect(state.limit).toBe(false)
    expect(state.lastError).toBe(
      "Command failed: 421 4.7.0 Try again later, closing connection. - gsmtp"
    )
  })

  test("a sending limit pauses an hour at once", () => {
    const state = pauseAfter(
      SENDER_READY,
      smtpError("EENVELOPE", "MAIL FROM", google.dailyLimit),
      now
    )
    expect(state.until).toEqual(new Date(now.getTime() + 60 * MINUTE))
    expect(state.limit).toBe(true)
    expect(state.failures).toBe(1)
  })

  test("masks addresses in the error it keeps", () => {
    const state = pauseAfter(
      SENDER_READY,
      smtpError("EENVELOPE", "MAIL FROM", "553 5.7.1 <tim.kuo@winlab.tw> no"),
      now
    )
    expect(state.lastError).toBe(
      "Command failed: 553 5.7.1 <ti***@winlab.tw> no"
    )
  })

  test("masks the failed mail's own recipients in the error it keeps", () => {
    const state = pauseAfter(
      SENDER_READY,
      smtpError("EMESSAGE", "DATA", "554 5.0.0 x@[10.0.0.1] refused"),
      now,
      ["x@[10.0.0.1]"]
    )
    expect(state.lastError).toBe(
      "Command failed: 554 5.0.0 x***@[10.0.0.1] refused"
    )
  })

  test("is paused only until its time", () => {
    const state = pauseAfter(SENDER_READY, busy, now)
    expect(senderPaused(SENDER_READY, now)).toBe(false)
    expect(senderPaused(state, now)).toBe(true)
    expect(senderPaused(state, new Date(now.getTime() + MINUTE))).toBe(false)
  })
})

describe("loneSuspectAfter", () => {
  test("charges the same lone suspect only after LONE_SUSPECT_LIMIT runs", () => {
    let state = null as ReturnType<typeof loneSuspectAfter>["state"] | null
    const charged: boolean[] = []
    for (let run = 1; run <= LONE_SUSPECT_LIMIT + 3; run++) {
      const next = loneSuspectAfter(state, "m1")
      state = next.state
      charged.push(next.charge)
    }
    expect(LONE_SUSPECT_LIMIT).toBe(3)
    expect(charged).toEqual([false, false, false, true, true, true])
    expect(state).toEqual({ mailId: "m1", runs: 6 })
  })

  test("starts over when a different mail is the lone suspect", () => {
    let state = loneSuspectAfter(null, "m1").state
    state = loneSuspectAfter(state, "m1").state
    state = loneSuspectAfter(state, "m1").state
    const other = loneSuspectAfter(state, "m2")
    expect(other).toEqual({ state: { mailId: "m2", runs: 1 }, charge: false })
  })
})

describe("afterLoneSuspect", () => {
  const start = new Date("2026-12-05T08:00:00Z")
  const failed = smtpError("EMESSAGE", "DATA", "554 5.0.0 Transaction failed")

  test("pauses on the first LONE_SUSPECT_LIMIT runs, then charges without pausing", () => {
    let sender = { pause: SENDER_READY, lone: null as LoneSuspect | null }
    let now = start
    const runs: { charge: boolean; wait: number | null }[] = []
    for (let run = 1; run <= LONE_SUSPECT_LIMIT + 3; run++) {
      const next = afterLoneSuspect(sender, "m1", failed, now)
      const paused = senderPaused(next.pause, now)
      runs.push({
        charge: next.charge,
        wait: paused
          ? (next.pause.until!.getTime() - now.getTime()) / MINUTE
          : null,
      })
      // A charge leaves the pause as it was, which had already ended (the
      // drain runs only when the sender is not paused).
      if (next.charge) expect(next.pause).toBe(sender.pause)
      sender = { pause: next.pause, lone: next.lone }
      now = new Date(Math.max(now.getTime(), next.pause.until!.getTime()))
    }
    expect(runs).toEqual([
      { charge: false, wait: 1 },
      { charge: false, wait: 5 },
      { charge: false, wait: 15 },
      { charge: true, wait: null },
      { charge: true, wait: null },
      { charge: true, wait: null },
    ])
    expect(sender.lone).toEqual({ mailId: "m1", runs: 6 })
    expect(sender.pause.failures).toBe(3)
  })

  test("a different mail starts over and pauses", () => {
    let sender = { pause: SENDER_READY, lone: null as LoneSuspect | null }
    for (let run = 1; run <= LONE_SUSPECT_LIMIT + 1; run++) {
      const next = afterLoneSuspect(sender, "m1", failed, start)
      sender = { pause: next.pause, lone: next.lone }
    }
    const other = afterLoneSuspect(sender, "m2", failed, start)
    expect(other.charge).toBe(false)
    expect(other.lone).toEqual({ mailId: "m2", runs: 1 })
    expect(senderPaused(other.pause, start)).toBe(true)
    expect(other.pause.failures).toBe(4)
  })
})

const now = new Date("2026-12-05T08:00:00Z")
const mail = { attempts: 0, redactAfterSend: true }

describe("afterAttempt", () => {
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

  test("a server error does not charge the mail and ends the run", () => {
    const error = smtpError(
      "ECONNECTION",
      "CONN",
      "421 4.7.0 <ab.cd@gmail.com> busy"
    )
    // Only last_error changes: attempts and next_attempt_at stay, so the
    // mail is still due when the sender resumes.
    expect(afterAttempt({ ...mail, attempts: 2 }, error, now)).toEqual({
      set: { lastError: "Command failed: 421 4.7.0 <ab***@gmail.com> busy" },
      outcome: "held",
      errorClass: "server",
      endRun: true,
    })
  })

  test("a server error never gives a mail up, however often it failed", () => {
    const error = smtpError("ECONNECTION", "CONN", undefined, "failed")
    expect(
      afterAttempt({ ...mail, attempts: MAX_ATTEMPTS - 1 }, error, now)
    ).toEqual({
      set: { lastError: "failed" },
      outcome: "held",
      errorClass: "server",
      endRun: true,
    })
  })

  test("a missing recipient gives the mail up at once and the run goes on", () => {
    const error = allRefused("550 5.1.1 <10abc@gmail.com> no such user")
    expect(
      afterAttempt({ attempts: 0, redactAfterSend: false }, error, now)
    ).toEqual({
      set: {
        attempts: 1,
        lastError:
          "Can't send mail - all recipients were rejected: 550 5.1.1 <10***@gmail.com> no such user",
        nextAttemptAt: null,
      },
      outcome: "given_up",
      errorClass: "recipient",
      endRun: false,
    })
  })

  test("a refused message is given up at once, its secret blanked", () => {
    const error = smtpError(
      "EMESSAGE",
      "DATA",
      google.tooLarge,
      "Message failed"
    )
    expect(afterAttempt(mail, error, now)).toMatchObject({
      set: { attempts: 1, nextAttemptAt: null, text: "", html: null },
      outcome: "given_up",
      errorClass: "message",
      endRun: false,
    })
  })

  test("a busy recipient is retried later and the run goes on", () => {
    const error = allRefused(google.tooQuickly)
    expect(afterAttempt({ ...mail, attempts: 2 }, error, now)).toMatchObject({
      set: {
        attempts: 3,
        nextAttemptAt: new Date(now.getTime() + 15 * MINUTE),
      },
      outcome: "retry",
      errorClass: "transient",
      endRun: false,
    })
  })

  test("a server error proved the mail's own is charged as transient", () => {
    // The drain tried another mail, which went out.
    const error = smtpError("EMESSAGE", "DATA", "554 5.0.0 Transaction failed")
    expect(
      afterAttempt({ ...mail, attempts: 1 }, error, now, "transient")
    ).toMatchObject({
      set: { attempts: 2, nextAttemptAt: new Date(now.getTime() + 5 * MINUTE) },
      outcome: "retry",
      errorClass: "transient",
    })
    expect(
      afterAttempt(
        { ...mail, attempts: MAX_ATTEMPTS - 1 },
        error,
        now,
        "transient"
      )
    ).toMatchObject({ outcome: "given_up", set: { nextAttemptAt: null } })
  })

  test("the mail's own recipients are masked in last_error", () => {
    const odd = '"john smith"@example.com'
    const error = smtpError("EMESSAGE", "DATA", `554 5.0.0 <${odd}> refused`)
    expect(
      afterAttempt({ ...mail, to: ["a@b.tw"], bcc: [odd] }, error, now).set
        .lastError
    ).toBe('Command failed: 554 5.0.0 <"j***@example.com> refused')
  })

  test("a busy recipient on the fifth attempt is given up", () => {
    const error = allRefused(google.outOfStorage)
    expect(
      afterAttempt({ ...mail, attempts: MAX_ATTEMPTS - 1 }, error, now)
    ).toMatchObject({
      set: {
        attempts: MAX_ATTEMPTS,
        nextAttemptAt: null,
        text: "",
        html: null,
      },
      outcome: "given_up",
      errorClass: "transient",
      endRun: false,
    })
  })
})

describe("stuckReport", () => {
  test("mail due 16 minutes ago is reported stuck", () => {
    const dueSince = new Date(now.getTime() - 16 * MINUTE)
    expect(
      stuckReport({ count: 3, dueSince }, now, true, SENDER_READY)
    ).toEqual({
      count: 3,
      overdueMinutes: 16,
      smtpConfigured: true,
      senderError: null,
      sendingLimit: false,
      pausedUntil: null,
    })
  })

  test("mail due 14 minutes ago is not stuck yet", () => {
    const dueSince = new Date(now.getTime() - 14 * MINUTE)
    expect(
      stuckReport({ count: 1, dueSince }, now, true, SENDER_READY)
    ).toBeNull()
  })

  test("nothing due is nothing to report", () => {
    expect(
      stuckReport({ count: 0, dueSince: null }, now, false, SENDER_READY)
    ).toBeNull()
  })

  test("mail waiting out a backoff is not stuck, however old it is", () => {
    // checkStuck counts only due mail; one whose next attempt is still
    // ahead is not overdue at all.
    const dueSince = new Date(now.getTime() + 45 * MINUTE)
    expect(
      stuckReport({ count: 1, dueSince }, now, true, SENDER_READY)
    ).toBeNull()
  })

  test("the report says when SMTP is not configured", () => {
    const dueSince = new Date(now.getTime() - 20 * MINUTE)
    expect(
      stuckReport({ count: 1, dueSince }, now, false, SENDER_READY)
    ).toMatchObject({ count: 1, overdueMinutes: 20, smtpConfigured: false })
  })

  test("the report carries the sender's pause and why", () => {
    const dueSince = new Date(now.getTime() - 30 * MINUTE)
    const paused = pauseAfter(
      SENDER_READY,
      smtpError("EENVELOPE", "MAIL FROM", google.dailyLimit),
      new Date(now.getTime() - 10 * MINUTE)
    )
    expect(stuckReport({ count: 2, dueSince }, now, true, paused)).toEqual({
      count: 2,
      overdueMinutes: 30,
      smtpConfigured: true,
      senderError: `Command failed: ${google.dailyLimit}`,
      sendingLimit: true,
      pausedUntil: new Date(now.getTime() + 50 * MINUTE),
    })
  })

  test("a pause that has ended is not reported as one", () => {
    const dueSince = new Date(now.getTime() - 30 * MINUTE)
    const ended = pauseAfter(
      SENDER_READY,
      smtpError("ECONNECTION", "CONN", google.tryLater),
      new Date(now.getTime() - 10 * MINUTE)
    )
    expect(stuckReport({ count: 1, dueSince }, now, true, ended)).toMatchObject(
      {
        senderError: `Command failed: ${google.tryLater}`,
        pausedUntil: null,
      }
    )
  })
})
