import { sql } from "drizzle-orm"
import {
  index,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core"

import { user } from "@/lib/db/auth-schema"

// The credential Stanny (the lab voice assistant) acts with while a member
// talks to it: the member's own rights, but only for the actions in
// STANNY_ACTIONS (lib/actions/stanny.ts) and only for an hour. A member has
// at most one live session; opening /stanny again revokes the last one.
// Only the SHA-256 of the "wst_" token is kept. Kept apart from api_keys so
// a session never counts toward a member's key limit or shows on /api-keys.
export const stannySessions = pgTable(
  "stanny_sessions",
  {
    id: uuid().defaultRandom().primaryKey(),
    userId: uuid()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    tokenHash: text().notNull().unique(),
    room: text().notNull(),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    revokedAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    index().on(table.userId),
    // At most one live (unrevoked) session per member.
    uniqueIndex("stanny_sessions_one_live")
      .on(table.userId)
      .where(sql`${table.revokedAt} is null`),
  ]
)
