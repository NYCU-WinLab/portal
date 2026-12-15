import {
  index,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core"

import { user } from "@/lib/db/auth-schema"
import { chatMessages } from "@/lib/db/chat"
import { mailOutbox } from "@/lib/db/mail"

// Lab announcements. Portal admins post, edit and delete; every member
// reads. mail_id is the mail that told the lab, when the post asked for one;
// editing never mails again. Since issue 517 each one is also a message in
// the WinLab channel (message_id; its thread_title is the title, its body
// the content). title and content stay here too, written with the message,
// so the code before 517 still reads every announcement after a rollback.
export const announcements = pgTable(
  "announcements",
  {
    id: uuid().defaultRandom().primaryKey(),
    title: text().notNull(),
    content: text().notNull(),
    authorId: uuid().references(() => user.id, { onDelete: "set null" }),
    mailId: uuid().references(() => mailOutbox.id, { onDelete: "set null" }),
    messageId: uuid()
      .unique()
      .references(() => chatMessages.id, { onDelete: "set null" }),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index().on(table.createdAt)]
)

// What changed for members, one row per release-notes/<slug>.md in the
// repo. The deploy's migrate step adds the files it has not seen, stamped
// with the commit being deployed (the bottom-left build) and the time.
export const releaseNotes = pgTable(
  "release_notes",
  {
    slug: text().primaryKey(),
    body: text().notNull(),
    sha: text().notNull(),
    publishedAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index().on(table.publishedAt)]
)

// When each member last closed the release dialog: it shows notes
// published after that.
export const releaseReads = pgTable("release_reads", {
  userId: uuid()
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  seenAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
})

/** Which announcements a member has read on the web; one that is missing
 * here and newer than 30 days shows as unread in their inbox. */
export const announcementReads = pgTable(
  "announcement_reads",
  {
    userId: uuid()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    announcementId: uuid()
      .notNull()
      .references(() => announcements.id, { onDelete: "cascade" }),
    readAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.announcementId] })]
)
