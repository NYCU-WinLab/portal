import { sql } from "drizzle-orm"
import {
  boolean,
  index,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core"

import { user } from "@/lib/db/auth-schema"
import { chatChannels, chatMessages } from "@/lib/db/chat"

// Voice and video calls in chat (issue 526): a call is one LiveKit room
// (`call_<id>`) on the lab's server, bound to one channel, with a card on
// the channel's timeline (message_id). At most one call is open in a
// channel. LiveKit's webhooks (passed on by meet) keep who is in it and
// close it when the room ends.
export const chatCalls = pgTable(
  "chat_calls",
  {
    id: uuid().defaultRandom().primaryKey(),
    channelId: uuid()
      .notNull()
      .references(() => chatChannels.id, { onDelete: "cascade" }),
    room: text().notNull().unique(),
    /** The card on the timeline: the starter's message. */
    messageId: uuid()
      .unique()
      .references(() => chatMessages.id, { onDelete: "set null" }),
    startedBy: uuid().references(() => user.id, { onDelete: "set null" }),
    startedAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
    endedAt: timestamp({ withTimezone: true }),
    /** The LiveKit identities in the room now (`<member id>.<device>`). */
    inCall: text()
      .array()
      .default(sql`'{}'::text[]`)
      .notNull(),
    /** Every member who was in it at some point: a dm call nobody else
     * joined was missed. */
    joined: uuid()
      .array()
      .default(sql`'{}'::uuid[]`)
      .notNull(),
    /** The dm peer who declined it. */
    declinedBy: uuid().references(() => user.id, { onDelete: "set null" }),
    /** Set while the call is being recorded (issue 623). */
    recordingSince: timestamp({ withTimezone: true }),
    /** The LiveKit egress that records it, once it started. */
    recordingEgress: text(),
    /** It was recorded at some point: meet has its files, by room. */
    recorded: boolean().default(false).notNull(),
  },
  (table) => [
    uniqueIndex("chat_calls_open")
      .on(table.channelId)
      .where(sql`${table.endedAt} is null`),
    index().on(table.channelId, table.startedAt),
  ]
)
