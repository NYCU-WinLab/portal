import { sql } from "drizzle-orm"
import {
  boolean,
  customType,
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

const bytea = customType<{ data: Buffer }>({ dataType: () => "bytea" })

// The wiki's categories, in the order a member meets them. Any member may
// add one; portal admins rename, reorder and remove. A system category has
// behaviour tied to its slug (people, events, places, lore: a member, a day,
// the timeline), so it keeps its slug and is never removed.
export const wikiCategories = pgTable("wiki_categories", {
  slug: text().primaryKey(),
  title: text().notNull().unique(),
  emoji: text().notNull(),
  order: integer().notNull().default(0),
  system: boolean().notNull().default(false),
  createdBy: uuid().references(() => user.id, { onDelete: "set null" }),
  createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
})

// The lab wiki. A page is Markdown with a few fields agents keep up to
// date: who owns it and where its facts come from. Every save adds a
// revision, so any change can be undone. Search matches substrings (ILIKE), which finds two-character
// Chinese words; the trigram indexes speed up terms of three characters
// or more.
export const wikiPages = pgTable(
  "wiki_pages",
  {
    id: uuid().defaultRandom().primaryKey(),
    path: text().notNull().unique(),
    category: text()
      .notNull()
      .references(() => wikiCategories.slug, { onDelete: "restrict" }),
    title: text().notNull(),
    summary: text().notNull().default(""),
    ownerId: uuid().references(() => user.id, { onDelete: "set null" }),
    sources: jsonb().$type<string[]>().notNull().default([]),
    oldPaths: jsonb().$type<string[]>().notNull().default([]),
    /** Position within the category; titles carry no numbers. */
    order: integer().notNull().default(0),
    /** Holds credentials: members only, never in an export. */
    sensitive: boolean().notNull().default(false),
    body: text().notNull(),
    /** A person page's member, when the person is one; one page each. */
    memberId: uuid()
      .unique()
      .references(() => user.id, { onDelete: "set null" }),
    /** The day an event page's story happened. */
    happenedOn: date({ mode: "string" }),
    revision: integer().notNull().default(1),
    updatedAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
    updatedBy: uuid().references(() => user.id, { onDelete: "set null" }),
  },
  (table) => [
    index().on(table.category),
    index().on(table.happenedOn),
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

// Pictures and attachments of wiki pages, served to members at
// /wiki/files/<name>. Kept in Postgres like the portal's other files.
export const wikiFiles = pgTable("wiki_files", {
  name: text().primaryKey(),
  type: text().notNull(),
  data: bytea().notNull(),
  uploadedBy: uuid().references(() => user.id, { onDelete: "set null" }),
  createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
})

// What each page's text links to (lib/wiki/links.ts: wiki:people/cindy,
// file:…, github:…#12), rewritten with the page on every save, so a page
// can list the pages that link to it. A target need not exist yet.
export const wikiLinks = pgTable(
  "wiki_links",
  {
    pageId: uuid()
      .notNull()
      .references(() => wikiPages.id, { onDelete: "cascade" }),
    target: text().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.pageId, table.target] }),
    index().on(table.target),
  ]
)

// A member who took themselves off a page that links to their person
// page: the page no longer lists among theirs, and on it their name shows
// without a link. Only the member themselves adds or removes one.
export const wikiHiddenMentions = pgTable(
  "wiki_hidden_mentions",
  {
    pageId: uuid()
      .notNull()
      .references(() => wikiPages.id, { onDelete: "cascade" }),
    memberId: uuid()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [primaryKey({ columns: [table.pageId, table.memberId] })]
)
