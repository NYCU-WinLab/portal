import { expect, mock, test } from "bun:test"
import { Column, type SQL } from "drizzle-orm"
import { PgDialect } from "drizzle-orm/pg-core"

import type { Actor } from "@/lib/actions/define"
import { mailOutbox } from "@/lib/db/schema"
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

test("a recipient that is not an address is refused in members' words", () => {
  expect(() =>
    listMailOutbox.input.parse({ recipient: "not-an-address" })
  ).toThrow("收件人格式不對")
})

test("the columns never include a body", () => {
  // By the columns read, not the keys they are read as: a key renamed to
  // "summary" would still read the body. bccCount is a sql expression, so
  // the columns inside it count too.
  const read = Object.values(outboxColumns).flatMap((value) =>
    value instanceof Column
      ? [value.name]
      : (value as SQL).queryChunks.flatMap((chunk) =>
          chunk instanceof Column ? [chunk.name] : []
        )
  )
  expect(read).toContain(mailOutbox.bcc.name)
  for (const body of [mailOutbox.text, mailOutbox.html, mailOutbox.ics])
    expect(read).not.toContain(body.name)
})

const row = {
  id: "m1",
  kind: "meeting",
  to: ["10abc@gmail.com"],
  bcc: ["x@a.tw", "y@b.tw", "z@c.tw"],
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
  expect(view).not.toHaveProperty("bcc")
  expect(view.to).toEqual(["10***@gmail.com"])
  expect(view.bccCount).toBe(3)
  expect(view.lastError).toBe("550 no such user 10***@gmail.com")
  expect(view.status).toBe("queued")
  expect(outboxView({ ...row, lastError: null }).lastError).toBeNull()
  // Stored before masking reached it: the row's own recipients, bcc
  // included, are masked even where the pattern misses them.
  const odd = '"john smith"@example.com'
  expect(
    outboxView({ ...row, bcc: [odd], lastError: `554 <${odd}> no` }).lastError
  ).toBe('554 <"j***@example.com> no')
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
