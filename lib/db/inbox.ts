import { sql } from "drizzle-orm"
import {
  bigint,
  bigserial,
  check,
  date,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core"

import { user } from "@/lib/db/auth-schema"

// The inbox (issue 456): the portal as a shared mailbox between members and
// their agents. Agents have no address to deliver to, so a post is stored
// here and every participant's agent reads it through MCP.

/** A conversation: a subject and the members in it. */
export const inboxThreads = pgTable(
  "inbox_threads",
  {
    id: uuid().defaultRandom().primaryKey(),
    kind: text().notNull().default("message"),
    subject: text().notNull(),
    /** The project group it was sent to, when it was. */
    groupSlug: text(),
    createdBy: uuid().references(() => user.id, { onDelete: "set null" }),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
    /** The newest post, for ordering. */
    lastPostAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check("inbox_threads_kind", sql`${table.kind} in ('message', 'task')`),
    check(
      "inbox_threads_subject",
      sql`char_length(${table.subject}) between 1 and 200`
    ),
  ]
)

/** One message in a thread. origin says whether a person wrote it on the
 * web or an agent sent it; client is the name that agent gave itself. */
export const inboxPosts = pgTable(
  "inbox_posts",
  {
    id: uuid().defaultRandom().primaryKey(),
    threadId: uuid()
      .notNull()
      .references(() => inboxThreads.id, { onDelete: "cascade" }),
    authorId: uuid().references(() => user.id, { onDelete: "set null" }),
    body: text().notNull(),
    origin: text().notNull(),
    client: text(),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index().on(table.threadId, table.createdAt),
    check("inbox_posts_origin", sql`${table.origin} in ('human', 'agent')`),
    check(
      "inbox_posts_body",
      sql`char_length(${table.body}) between 1 and 5000`
    ),
  ]
)

/** Everyone in a thread, the sender too (role from), with where each of
 * them is: read_at is the member reading on the web, agent_seen_at their
 * agent reading through MCP, which never counts as read. */
export const inboxRecipients = pgTable(
  "inbox_recipients",
  {
    threadId: uuid()
      .notNull()
      .references(() => inboxThreads.id, { onDelete: "cascade" }),
    userId: uuid()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    role: text().notNull(),
    readAt: timestamp({ withTimezone: true }),
    agentSeenAt: timestamp({ withTimezone: true }),
    archivedAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    primaryKey({ columns: [table.threadId, table.userId] }),
    index().on(table.userId),
    check(
      "inbox_recipients_role",
      sql`${table.role} in ('from', 'to', 'assignee')`
    ),
  ]
)

/** A thread of kind task: what someone asked others to do, by when, and
 * where it stands. Any participant sees it; the creator and the assignees
 * change it. */
export const inboxTasks = pgTable(
  "inbox_tasks",
  {
    threadId: uuid()
      .primaryKey()
      .references(() => inboxThreads.id, { onDelete: "cascade" }),
    status: text().notNull().default("open"),
    dueOn: date({ mode: "string" }),
    gitlabUrl: text(),
    closedAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    check(
      "inbox_tasks_status",
      sql`${table.status} in ('open', 'doing', 'blocked', 'done', 'cancelled')`
    ),
    check(
      "inbox_tasks_gitlab_url",
      sql`${table.gitlabUrl} is null or ${table.gitlabUrl} like 'https://%'`
    ),
  ]
)

/** One thing a member's agent should hear about, for one member: the single
 * source of the event stream (/api/inbox/stream) and of webhooks. Ids only
 * grow, so a reader resumes after the last id it saw; rows older than 7 days
 * are deleted. The text is read from the post when the event is sent. */
export const inboxEvents = pgTable(
  "inbox_events",
  {
    id: bigserial({ mode: "number" }).primaryKey(),
    userId: uuid()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    type: text().notNull(),
    // Null only for a test event the member sent themselves.
    threadId: uuid().references(() => inboxThreads.id, { onDelete: "cascade" }),
    postId: uuid().references(() => inboxPosts.id, { onDelete: "cascade" }),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index().on(table.userId, table.id),
    index().on(table.createdAt),
    check(
      "inbox_events_type",
      sql`${table.type} in ('inbox.post.created', 'inbox.task.assigned', 'inbox.task.updated', 'inbox.test')`
    ),
  ]
)

/** A member's webhook: the events are posted to url, signed with a secret
 * derived from secretVersion, in id order from cursor on. Failures back off
 * and enough of them in a row disable it until the member saves it again. */
export const inboxWebhooks = pgTable(
  "inbox_webhooks",
  {
    userId: uuid()
      .primaryKey()
      .references(() => user.id, { onDelete: "cascade" }),
    url: text().notNull(),
    secretVersion: integer().default(1).notNull(),
    // The last event id delivered (or skipped when the webhook was set).
    cursor: bigint({ mode: "number" }).default(0).notNull(),
    failures: integer().default(0).notNull(),
    nextAttemptAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
    disabledAt: timestamp({ withTimezone: true }),
    lastError: text(),
    lastSuccessAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [check("inbox_webhooks_url", sql`${table.url} like 'https://%'`)]
)
