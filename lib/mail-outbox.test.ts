import { expect, test } from "bun:test"

import {
  MAX_ATTEMPTS,
  maskAddress,
  maskAddresses,
  mailStatus,
  outboxBodyAfterSend,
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
