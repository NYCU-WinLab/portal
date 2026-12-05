import { expect, mock, test } from "bun:test"
import { PgDialect } from "drizzle-orm/pg-core"

import type { Actor } from "@/lib/actions/define"
import { Refusal } from "@/lib/refusal"

// The database is stubbed so that no query runs; the admin check refuses.
let queried = 0
const db = await import("@/lib/db")
mock.module("@/lib/db", () => ({
  ...db,
  db: {
    select: () => {
      queried++
      throw new Error("no query expected")
    },
  },
}))
const authz = await import("@/lib/actions/authz")
mock.module("@/lib/actions/authz", () => ({
  ...authz,
  requireAdmin: async () => {
    throw new Refusal("只有管理員可以這樣做")
  },
}))

// A fresh copy of define: another test file may have loaded it already,
// bound to its own stub of the admin check.
const fresh = "@/lib/actions/define?mail-outbox"
const { runAction } = (await import(
  fresh
)) as typeof import("@/lib/actions/define")
const { listMailOutbox, outboxColumns, outboxView, statusCondition } =
  await import("@/lib/actions/mail-outbox")

const actor: Actor = { userId: "u1", via: "web" }
const dialect = new PgDialect({ casing: "snake_case" })

test("a non-admin is refused before any query", async () => {
  await expect(runAction(listMailOutbox, actor, {})).rejects.toBeInstanceOf(
    Refusal
  )
  expect(queried).toBe(0)
})

test("the columns never include a body", () => {
  const keys = Object.keys(outboxColumns)
  for (const key of ["text", "html", "ics"]) expect(keys).not.toContain(key)
})

const row = {
  id: "m1",
  kind: "meeting",
  to: ["10abc@gmail.com"],
  bccCount: 3,
  subject: "Hello",
  createdAt: new Date("2026-01-01T00:00:00Z"),
  sentAt: null,
  nextAttemptAt: new Date("2026-01-01T00:05:00Z"),
  attempts: 1,
  lastError: "550 no such user 10abc@gmail.com",
}

test("outboxView masks, counts and drops bodies", () => {
  const view = outboxView({
    ...row,
    text: "secret",
    html: "<p>secret</p>",
  } as typeof row)
  expect(view).not.toHaveProperty("text")
  expect(view).not.toHaveProperty("html")
  expect(view.to).toEqual(["10***@gmail.com"])
  expect(view.bccCount).toBe(3)
  expect(view.lastError).toBe("550 no such user 10***@gmail.com")
  expect(view.status).toBe("queued")
  expect(outboxView({ ...row, lastError: null }).lastError).toBeNull()
  expect(outboxView({ ...row, sentAt: new Date() }).status).toBe("sent")
  expect(outboxView({ ...row, nextAttemptAt: null }).status).toBe("failed")
})

const render = (status: "queued" | "sent" | "failed") => {
  const { sql, params } = dialect.sqlToQuery(statusCondition(status)!)
  return { sql, params }
}

test("statusCondition matches mailStatus", () => {
  expect(render("sent")).toEqual({
    sql: '"mail_outbox"."sent_at" is not null',
    params: [],
  })
  expect(render("failed")).toEqual({
    sql: '("mail_outbox"."sent_at" is null and ("mail_outbox"."next_attempt_at" is null or "mail_outbox"."attempts" >= $1))',
    params: [5],
  })
  expect(render("queued")).toEqual({
    sql: '("mail_outbox"."sent_at" is null and "mail_outbox"."next_attempt_at" is not null and "mail_outbox"."attempts" < $1)',
    params: [5],
  })
})
