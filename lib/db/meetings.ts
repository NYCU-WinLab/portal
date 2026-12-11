import { sql } from "drizzle-orm"
import {
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  time,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core"

import { user } from "@/lib/db/auth-schema"

export const meetingKinds = ["regular", "holiday", "speaker", "thesis"] as const
export type MeetingKind = (typeof meetingKinds)[number]

// The papers a presenter may choose from. Admins add them; a regular week's
// paper must be one of these.
export const papers = pgTable("papers", {
  id: uuid().defaultRandom().primaryKey(),
  title: text().notNull(),
  url: text(),
  /** Where it was published, e.g. "NSDI'24". */
  venue: text(),
  addedBy: uuid().references(() => user.id, { onDelete: "set null" }),
  createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
})

// Topics papers are filed under (SDN, Kernel/eBPF, ...). A category, so it
// never gets a color (DESIGN.md Status and categories). Names are unique
// ignoring case.
export const paperTags = pgTable(
  "paper_tags",
  {
    id: uuid().defaultRandom().primaryKey(),
    name: text().notNull(),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("paper_tags_name_unique").on(sql`lower(${table.name})`),
  ]
)

export const paperTagLinks = pgTable(
  "paper_tag_links",
  {
    paperId: uuid()
      .notNull()
      .references(() => papers.id, { onDelete: "cascade" }),
    tagId: uuid()
      .notNull()
      .references(() => paperTags.id, { onDelete: "cascade" }),
  },
  (table) => [primaryKey({ columns: [table.paperId, table.tagId] })]
)

// Members who chose to see papers already presented on the paper list. No
// row is the default: presented papers are hidden.
export const showPresentedPapers = pgTable("show_presented_papers", {
  userId: uuid()
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
})

// The first week of classes of each semester, one per semester window
// (lib/semester.ts), and how many weeks of classes it has, both as the admin
// set them when generating it. Week labels are counted from them: 第 1 週 to
// 第 <weeks> 週, 寒假 or 暑假 before and after.
export const semesters = pgTable("semesters", {
  start: date({ mode: "string" }).primaryKey(),
  weeks: integer().notNull().default(16),
})

// One row per Monday lab meeting; the date is the key members use.
// kind replaces the old holiday / speaker / thesis flags, so they cannot
// clash. title is free text for a speaker or thesis week (and for weeks
// imported from before the paper rule); a regular week names a paper.
export const meetings = pgTable(
  "meetings",
  {
    id: uuid().defaultRandom().primaryKey(),
    date: date({ mode: "string" }).notNull().unique(),
    kind: text({ enum: meetingKinds }).notNull().default("regular"),
    /** Why a holiday week has no meeting, e.g. "國慶日". */
    holiday: text(),
    presenterId: uuid().references(() => user.id, { onDelete: "set null" }),
    paperId: uuid().references(() => papers.id, { onDelete: "restrict" }),
    title: text(),
    slidesUrl: text(),
    recordingUrl: text(),
    notes: text(),
    location: text().notNull().default("EC411"),
    startsAt: time().notNull().default("15:30"),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check(
      "meetings_kind_known",
      sql`${table.kind} in ('regular', 'holiday', 'speaker', 'thesis')`
    ),
    // Only a regular or thesis week has a member presenting.
    check(
      "meetings_presenter_kind",
      sql`${table.presenterId} is null or ${table.kind} in ('regular', 'thesis')`
    ),
    check(
      "meetings_paper_kind",
      sql`${table.paperId} is null or ${table.kind} = 'regular'`
    ),
  ]
)

// Who presents, in turn. Within a status (doctoral before master) members go
// by cohort, which Keycloak holds; position orders a cohort.
export const presenters = pgTable("presenters", {
  userId: uuid()
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  position: integer().notNull(),
  createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
})

// Who asks questions each week. manual seats were picked by an admin and are
// never moved by the automatic assignment.
export const meetingQuestioners = pgTable(
  "meeting_questioners",
  {
    meetingId: uuid()
      .notNull()
      .references(() => meetings.id, { onDelete: "cascade" }),
    userId: uuid()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    manual: boolean().notNull().default(false),
  },
  (table) => [
    primaryKey({ columns: [table.meetingId, table.userId] }),
    index().on(table.userId),
  ]
)

// The weekly mails already sent, by the Monday they are about (kind title:
// the presenter's reminder; announce: the lab's announcement), so a restart
// or a second process never sends one twice.
export const meetingMailRuns = pgTable(
  "meeting_mail_runs",
  {
    date: date({ mode: "string" }).notNull(),
    kind: text().notNull(),
    ranAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [primaryKey({ columns: [table.date, table.kind] })]
)

// Every change to the schedule or the presenter list, one row per week or
// presenter that changed, written in the same transaction as the change
// (changeSchedule). target week: date is the week (its new date when moved),
// member its presenter after the change (before it, when deleted), and
// before / after hold only the fields that changed (null when the week was
// added or deleted). target presenter: member is who was added, removed or
// moved, and before / after hold their position. user_id is the member who
// acted (null for a service key, named in service); action is the action's
// name. at is the clock time of the write, taken after the schedule lock, so
// it follows the order the changes happened. The automatic questioner
// assignment is not recorded; manual picks are, including ones it drops.
export const meetingChanges = pgTable(
  "meeting_changes",
  {
    id: uuid().defaultRandom().primaryKey(),
    at: timestamp({ withTimezone: true })
      .default(sql`clock_timestamp()`)
      .notNull(),
    userId: uuid().references(() => user.id, { onDelete: "set null" }),
    via: text().notNull(),
    service: text(),
    agent: text(),
    action: text().notNull(),
    target: text().notNull(),
    date: date({ mode: "string" }),
    memberId: uuid().references(() => user.id, { onDelete: "set null" }),
    before: jsonb().$type<Record<string, unknown>>(),
    after: jsonb().$type<Record<string, unknown>>(),
  },
  (table) => [
    index().on(table.at),
    index().on(table.date),
    check(
      "meeting_changes_target",
      sql`${table.target} in ('week', 'presenter')`
    ),
  ]
)
