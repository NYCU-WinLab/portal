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
    // Required since issue 810: members are never deleted, and a post with
    // no author showed up as one who had left the lab.
    authorId: uuid()
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    mailId: uuid().references(() => mailOutbox.id, { onDelete: "set null" }),
    messageId: uuid()
      .unique()
      .references(() => chatMessages.id, { onDelete: "set null" }),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index().on(table.createdAt)]
)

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
