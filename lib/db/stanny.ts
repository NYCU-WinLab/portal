import { sql } from "drizzle-orm"
import {
  bigserial,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core"

import { user } from "@/lib/db/auth-schema"
import { chatChannels, chatMessages } from "@/lib/db/chat"

// The credential Stanny (the lab voice assistant) acts with while a member
// talks to it: the member's own rights, but only for the actions in
// STANNY_ACTIONS (lib/actions/stanny.ts) and only for an hour. Opening
// /stanny again revokes the member's older sessions, but only once the new
// room has started, so two live rows overlap briefly.
// Only the SHA-256 of the "wst_" token is kept. Kept apart from api_keys so
// a session never counts toward a member's key limit or shows on /api-keys.
//
// surface says where the member is talking (issue 596), and decides what
// memory the session reads: "voice" (/stanny and a chat call) and "dm" (the
// member's direct message with Stanny) get the member's private memory;
// "channel" and "meeting" get only public memory. channelId is the dm or
// channel.
export const stannySessions = pgTable(
  "stanny_sessions",
  {
    id: uuid().defaultRandom().primaryKey(),
    userId: uuid()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    tokenHash: text().notNull().unique(),
    room: text().notNull(),
    surface: text().default("voice").notNull(),
    channelId: uuid().references(() => chatChannels.id, {
      onDelete: "cascade",
    }),
    // A channel session answers one question (issue 711): the message that
    // @mentioned Stanny. Also what the hourly limit counts.
    messageId: uuid().references(() => chatMessages.id, {
      onDelete: "cascade",
    }),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    revokedAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    index().on(table.userId),
    check(
      "stanny_sessions_surface",
      sql`${table.surface} in ('voice', 'dm', 'channel', 'meeting')`
    ),
  ]
)

// Stanny's memory of one member (issue 596), shared by voice, the chat dm
// and later meetings. Facts are what the member said about themselves;
// public ones are what a member asked Stanny to remember for everyone,
// shown with their author. Everything else is private to its member.
export const stannyFacts = pgTable(
  "stanny_facts",
  {
    id: uuid().defaultRandom().primaryKey(),
    userId: uuid()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    fact: text().notNull(),
    importance: smallint().default(3).notNull(),
    public: boolean().default(false).notNull(),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index().on(table.userId),
    index("stanny_facts_public")
      .on(table.createdAt)
      .where(sql`${table.public}`),
    check(
      "stanny_facts_fact",
      sql`char_length(${table.fact}) between 1 and 300`
    ),
    check("stanny_facts_importance", sql`${table.importance} between 1 and 5`),
  ]
)

/** One line per conversation, written when it ends. */
export const stannyEpisodes = pgTable(
  "stanny_episodes",
  {
    id: uuid().defaultRandom().primaryKey(),
    userId: uuid()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    surface: text().notNull(),
    summary: text().notNull(),
    day: date({ mode: "string" }).notNull(),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index().on(table.userId, table.day),
    check("stanny_episodes_surface", sql`${table.surface} in ('voice', 'dm')`),
    check(
      "stanny_episodes_summary",
      sql`char_length(${table.summary}) between 1 and 1000`
    ),
  ]
)

/** Older episodes squeezed: one line per week ("2026-12-14", its Monday),
 * then one per month ("2026-12"). rolled marks a week folded into its month. */
export const stannyDigests = pgTable(
  "stanny_digests",
  {
    id: uuid().defaultRandom().primaryKey(),
    userId: uuid()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    level: text().notNull(),
    key: text().notNull(),
    text: text().notNull(),
    rolled: boolean().default(false).notNull(),
  },
  (table) => [
    uniqueIndex().on(table.userId, table.level, table.key),
    check("stanny_digests_level", sql`${table.level} in ('week', 'month')`),
    check(
      "stanny_digests_key",
      sql`(${table.level} = 'week' and ${table.key} ~ '^\\d{4}-\\d{2}-\\d{2}$') or (${table.level} = 'month' and ${table.key} ~ '^\\d{4}-\\d{2}$')`
    ),
    check(
      "stanny_digests_text",
      sql`char_length(${table.text}) between 1 and 1000`
    ),
  ]
)

/** The rest, one row per member: the reflection ("what I know about you",
 * rewritten at most weekly) and the bond (closeness points, talk days, the
 * chosen style; stanny/bond.py owns its shape). */
export const stannyProfiles = pgTable("stanny_profiles", {
  userId: uuid()
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  reflection: text(),
  reflectedAt: timestamp({ withTimezone: true }),
  bond: jsonb().$type<Record<string, unknown>>().default({}).notNull(),
  updatedAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
})

/** What each model call cost, priced by the portal from its token counts,
 * so the daily and monthly limits count money (Loki 12-15: US$0.5 per
 * member per day, US$150 a month for the lab). */
export const stannyUsage = pgTable(
  "stanny_usage",
  {
    id: bigserial({ mode: "number" }).primaryKey(),
    userId: uuid().references(() => user.id, { onDelete: "set null" }),
    surface: text().notNull(),
    model: text().notNull(),
    inputTokens: integer().notNull(),
    cacheReadTokens: integer().notNull(),
    cacheWriteTokens: integer().notNull(),
    outputTokens: integer().notNull(),
    usd: numeric({ precision: 12, scale: 6 }).notNull(),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index().on(table.createdAt),
    index().on(table.userId, table.createdAt),
  ]
)
