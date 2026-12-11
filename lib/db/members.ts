import { sql } from "drizzle-orm"
import {
  check,
  index,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core"

import { user } from "@/lib/db/auth-schema"

// The names members call each other besides the ones Keycloak holds:
// nicknames (cindy, mike), a GitHub login, an English name. resolve_member
// reads them, so an agent told "send this to mike" finds the member. An
// alias belongs to one member: case aside, two members never share one.
export const memberAliases = pgTable(
  "member_aliases",
  {
    id: uuid().defaultRandom().primaryKey(),
    userId: uuid()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    alias: text().notNull(),
    createdBy: uuid().references(() => user.id, { onDelete: "set null" }),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("member_aliases_alias").on(sql`lower(${table.alias})`),
    index().on(table.userId),
    check(
      "member_aliases_alias_shape",
      sql`${table.alias} = btrim(${table.alias}) and char_length(${table.alias}) between 1 and 40 and ${table.alias} !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'`
    ),
  ]
)
