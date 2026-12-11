import { sql } from "drizzle-orm"
import {
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core"

import { user } from "@/lib/db/auth-schema"

// The lab wiki. A page is Markdown with a few fields agents keep up to
// date: who owns it, when someone last checked it against reality, where
// its facts come from. Every save adds a revision, so any change can be
// undone. Search matches substrings (ILIKE), which finds two-character
// Chinese words; the trigram indexes speed up terms of three characters
// or more.
export const wikiPages = pgTable(
  "wiki_pages",
  {
    id: uuid().defaultRandom().primaryKey(),
    path: text().notNull().unique(),
    category: text().notNull(),
    title: text().notNull(),
    summary: text().notNull().default(""),
    ownerId: uuid().references(() => user.id, { onDelete: "set null" }),
    verifiedAt: date({ mode: "string" }),
    sources: jsonb().$type<string[]>().notNull().default([]),
    oldPaths: jsonb().$type<string[]>().notNull().default([]),
    body: text().notNull(),
    revision: integer().notNull().default(1),
    updatedAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
    updatedBy: uuid().references(() => user.id, { onDelete: "set null" }),
  },
  (table) => [
    index().on(table.category),
    index("wiki_pages_title_trgm").using(
      "gin",
      sql`${table.title} gin_trgm_ops`
    ),
    index("wiki_pages_body_trgm").using("gin", sql`${table.body} gin_trgm_ops`),
  ]
)

export const wikiRevisions = pgTable(
  "wiki_revisions",
  {
    pageId: uuid()
      .notNull()
      .references(() => wikiPages.id, { onDelete: "cascade" }),
    revision: integer().notNull(),
    title: text().notNull(),
    body: text().notNull(),
    authorId: uuid().references(() => user.id, { onDelete: "set null" }),
    via: text().notNull(),
    reason: text().notNull().default(""),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [primaryKey({ columns: [table.pageId, table.revision] })]
)
