import { expect, test } from "bun:test"

import {
  MAX_ATTEMPTS,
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
