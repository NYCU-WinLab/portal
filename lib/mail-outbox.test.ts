import { expect, test } from "bun:test"

import {
  errorText,
  MAX_ATTEMPTS,
  maskAddress,
  maskAddresses,
  mailStatus,
  outboxBodyAfterSend,
  upcomingRetry,
} from "@/lib/mail-outbox"

test("a mail marked redact_after_send loses its body once sent", () => {
  expect(outboxBodyAfterSend(true)).toEqual({ text: "", html: null })
})

test("any other mail keeps its body", () => {
  expect(outboxBodyAfterSend(false)).toEqual({})
})

const queued = { sentAt: null, attempts: 0, nextAttemptAt: new Date() }

test("a mail with sent_at is sent", () => {
  expect(mailStatus({ ...queued, sentAt: new Date() })).toBe("sent")
})

test("a mail without a next attempt time has failed", () => {
  expect(mailStatus({ ...queued, nextAttemptAt: null })).toBe("failed")
})

test("a mail at the attempt limit has failed even with a next attempt time", () => {
  expect(mailStatus({ ...queued, attempts: MAX_ATTEMPTS })).toBe("failed")
})

test("a mail with attempts left and a next attempt time is queued", () => {
  expect(mailStatus({ ...queued, attempts: MAX_ATTEMPTS - 1 })).toBe("queued")
})

test("an address keeps two characters of its local part and its domain", () => {
  expect(maskAddress("10abc@gmail.com")).toBe("10***@gmail.com")
})

test("a short local part keeps only its first character", () => {
  expect(maskAddress("ab@winlab.tw")).toBe("a***@winlab.tw")
  expect(maskAddress("a@winlab.tw")).toBe("a***@winlab.tw")
})

test("a text without an @ is hidden whole", () => {
  expect(maskAddress("someone")).toBe("so***")
})

test("every address in an SMTP error is masked", () => {
  expect(
    maskAddresses(
      "Recipient command failed: 550-5.1.1 <student.one@gmail.com>: The email account that you tried to reach does not exist"
    )
  ).toBe(
    "Recipient command failed: 550-5.1.1 <st***@gmail.com>: The email account that you tried to reach does not exist"
  )
  expect(
    maskAddresses('Invalid recipient "x@a.tw", also bob.smith+lab@nycu.edu.tw')
  ).toBe('Invalid recipient "x***@a.tw", also bo***@nycu.edu.tw')
})

test("a text without addresses is left as it is", () => {
  expect(maskAddresses("Connection timeout")).toBe("Connection timeout")
})

test("an internationalized domain is masked", () => {
  expect(maskAddresses("550 5.1.1 <user@例子.tw> no such user")).toBe(
    "550 5.1.1 <us***@例子.tw> no such user"
  )
  expect(maskAddresses("to 하나@도메인.한국 failed")).toBe(
    "to 하***@도메인.한국 failed"
  )
})

test("a single-label domain is masked", () => {
  expect(maskAddresses("Invalid recipient root@localhost")).toBe(
    "Invalid recipient ro***@localhost"
  )
})

test("an apostrophe in the local part is masked with it", () => {
  expect(maskAddresses("550 <o'brien@x.com> no such user")).toBe(
    "550 <o'***@x.com> no such user"
  )
  // A quote around the address is not part of it.
  expect(maskAddresses("Invalid recipient 'x@a.tw'")).toBe(
    "Invalid recipient 'x***@a.tw'"
  )
})

test("a long run of address-like text is masked without stalling", () => {
  const text = `${"a.".repeat(5000)}@${"b-".repeat(5000)}c`
  const started = performance.now()
  expect(maskAddresses(text)).toStartWith("a.***@")
  expect(maskAddresses("x".repeat(20_000))).toBe("x".repeat(20_000))
  expect(maskAddresses("a'".repeat(2000))).toBe("a'".repeat(2000))
  expect(performance.now() - started).toBeLessThan(1000)
})

test("a mail's own recipients are masked even where the pattern misses", () => {
  const quoted = '"john smith"@example.com'
  // The general pattern cannot see a quoted local part with a space.
  expect(maskAddresses(`550 <${quoted}> no`)).toContain("john smith")
  expect(maskAddresses(`550 <${quoted}> no`, [quoted])).toBe(
    '550 <"j***@example.com> no'
  )
  // Matched in any case; the other addresses still go through the pattern.
  expect(maskAddresses("<AB@X.TW> and cd.ef@y.tw refused", ["ab@x.tw"])).toBe(
    "<A***@X.TW> and cd***@y.tw refused"
  )
})

test("a recipient is masked once, never twice", () => {
  // One pass: a short local part keeps its mask, not a***->a****.
  expect(maskAddresses("<a@x.tw>", ["a@x.tw"])).toBe("<a***@x.tw>")
  // An empty recipient matches nothing.
  expect(maskAddresses("Connection timeout", [""])).toBe("Connection timeout")
})

test("errorText masks the mail's recipients too", () => {
  expect(
    errorText(new Error('550 "john smith"@example.com refused'), [
      '"john smith"@example.com',
    ])
  ).toBe('550 "j***@example.com refused')
})

test("a retry time is shown only while it is still ahead", () => {
  const now = new Date("2026-12-05T06:40:00Z")
  const later = new Date("2026-12-05T06:55:00Z")
  const passed = new Date("2026-12-05T06:03:00Z")
  expect(upcomingRetry({ attempts: 2, nextAttemptAt: later }, now)).toEqual(
    later
  )
  // Held while the sender is paused: the time has passed, so it is not a
  // retry time any more.
  expect(upcomingRetry({ attempts: 2, nextAttemptAt: passed }, now)).toBeNull()
  expect(upcomingRetry({ attempts: 2, nextAttemptAt: now }, now)).toBeNull()
  expect(upcomingRetry({ attempts: 0, nextAttemptAt: later }, now)).toBeNull()
  expect(upcomingRetry({ attempts: 2, nextAttemptAt: null }, now)).toBeNull()
})
