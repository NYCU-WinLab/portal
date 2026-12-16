import { sql } from "drizzle-orm"
import {
  boolean,
  check,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core"

import { user } from "@/lib/db/auth-schema"
import { chatMessages } from "@/lib/db/chat"

// Polls in chat (issue 692): a message whose body is the question, with
// options and one vote per member and option. Nothing runs when a poll
// closes: it is closed once closes_at has passed on the database's clock, or
// once its author set closed_at.
export const chatPolls = pgTable("chat_polls", {
  messageId: uuid()
    .primaryKey()
    .references(() => chatMessages.id, { onDelete: "cascade" }),
  multiple: boolean().notNull(),
  closesAt: timestamp({ withTimezone: true }),
  closedAt: timestamp({ withTimezone: true }),
})

export const chatPollOptions = pgTable(
  "chat_poll_options",
  {
    id: uuid().defaultRandom().primaryKey(),
    messageId: uuid()
      .notNull()
      .references(() => chatPolls.messageId, { onDelete: "cascade" }),
    position: integer().notNull(),
    text: text().notNull(),
  },
  (table) => [
    unique().on(table.messageId, table.position),
    check(
      "chat_poll_options_text",
      sql`char_length(${table.text}) between 1 and 100`
    ),
  ]
)

/** Members only: an agent account never counts as a voter. */
export const chatPollVotes = pgTable(
  "chat_poll_votes",
  {
    optionId: uuid()
      .notNull()
      .references(() => chatPollOptions.id, { onDelete: "cascade" }),
    userId: uuid()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.optionId, table.userId] }),
    index().on(table.userId),
  ]
)
