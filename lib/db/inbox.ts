import { sql } from "drizzle-orm"
import {
  bigint,
  boolean,
  bigserial,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core"

import { user } from "@/lib/db/auth-schema"
import { agents, chatChannels, chatMessages } from "@/lib/db/chat"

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
    // The sender's own id for this post: the same one again from the same
    // author returns the first post instead of a second.
    clientRef: text(),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index().on(table.threadId, table.createdAt),
    uniqueIndex("inbox_posts_client_ref")
      .on(table.authorId, table.clientRef)
      .where(sql`${table.clientRef} is not null`),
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

/** One thing a member's agent, or an agent account, should hear about: the
 * single source of the event stream (/api/inbox/stream) and of webhooks.
 * Ids only grow, so a reader resumes after the last id it saw; rows older
 * than 7 days are deleted. The text is read from the post or message when
 * the event is sent. inbox.* events name a thread and post; chat.* events
 * (issue 497) a channel and a message. */
export const inboxEvents = pgTable(
  "inbox_events",
  {
    id: bigserial({ mode: "number" }).primaryKey(),
    userId: uuid().references(() => user.id, { onDelete: "cascade" }),
    agentId: uuid().references(() => agents.id, { onDelete: "cascade" }),
    type: text().notNull(),
    // Null only for a test event the member sent themselves. Since issue
    // 497 a thread is its root chat message and a post a chat message.
    threadId: uuid().references(() => chatMessages.id, {
      onDelete: "cascade",
    }),
    postId: uuid().references(() => chatMessages.id, { onDelete: "cascade" }),
    channelId: uuid().references(() => chatChannels.id, {
      onDelete: "cascade",
    }),
    messageId: uuid().references(() => chatMessages.id, {
      onDelete: "cascade",
    }),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index().on(table.userId, table.id),
    index().on(table.agentId, table.id),
    index().on(table.createdAt),
    check(
      "inbox_events_one",
      sql`(${table.userId} is null) <> (${table.agentId} is null)`
    ),
    check(
      "inbox_events_type",
      sql`${table.type} in ('inbox.post.created', 'inbox.task.assigned', 'inbox.task.updated', 'inbox.test', 'chat.message.created', 'chat.message.updated', 'chat.reaction.updated', 'chat.poll.updated', 'chat.read', 'chat.channel.updated', 'chat.task.updated', 'owner.task.assigned', 'owner.mentioned', 'owner.direct_message', 'agent.mentioned', 'agent.direct_message', 'owner.announcement')`
    ),
  ]
)

/** A webhook of a member (their inbox events) or of one of their agents (its
 * notices, issue 528), at most one each: the events are posted to url, signed
 * with a secret derived from secretVersion, in id order from cursor on.
 * Failures back off and enough of them in a row disable it until the member
 * saves it again. */
export const inboxWebhooks = pgTable(
  "inbox_webhooks",
  {
    id: uuid().defaultRandom().primaryKey(),
    userId: uuid()
      .unique()
      .references(() => user.id, { onDelete: "cascade" }),
    agentId: uuid()
      .unique()
      .references(() => agents.id, { onDelete: "cascade" }),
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
  (table) => [
    check("inbox_webhooks_url", sql`${table.url} like 'https://%'`),
    check(
      "inbox_webhooks_one",
      sql`(${table.userId} is null) <> (${table.agentId} is null)`
    ),
  ]
)

/** A member's inbox settings. hold_agent_sends is no longer read (holding
 * agent sends was retired, ui issue 121); a later migration drops it. */
export const inboxSettings = pgTable(
  "inbox_settings",
  {
    userId: uuid()
      .primaryKey()
      .references(() => user.id, { onDelete: "cascade" }),
    holdAgentSends: boolean().default(false).notNull(),
    // How the member hears of new items by mail: immediate, daily or off.
    mailMessages: text().default("daily").notNull(),
    mailTasks: text().default("immediate").notNull(),
    // Whether the member's agents hear of what concerns the member (issue
    // 515): tasks assigned to them, @mentions, direct messages. On unless
    // the member turned it off on /agents.
    agentTasks: boolean().default(true).notNull(),
    agentMentions: boolean().default(true).notNull(),
    agentMessages: boolean().default(true).notNull(),
    // Whether a push shows the text on the lock screen (issue 518). Off:
    // the lock screen says who wrote, not what.
    pushPreview: boolean().default(false).notNull(),
    // When the last daily digest was taken: one a day, whichever process.
    lastDigestAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    check(
      "inbox_settings_mail",
      sql`${table.mailMessages} in ('immediate', 'daily', 'off') and ${table.mailTasks} in ('immediate', 'daily', 'off')`
    ),
  ]
)

/** A member who will not hear from another: new threads and tasks from
 * them are refused, and their replies in shared threads stay quiet. */
export const inboxBlocks = pgTable(
  "inbox_blocks",
  {
    userId: uuid()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    blockedId: uuid()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.blockedId] })]
)

/** Sends held for a member's leave, from before holding was retired
 * (ui issue 121). Nothing writes or reads it; a later migration drops it. */
export const inboxHeldSends = pgTable(
  "inbox_held_sends",
  {
    id: uuid().defaultRandom().primaryKey(),
    authorId: uuid()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    // Set when the member's agent account sent it: it runs as that agent.
    agentId: uuid().references(() => agents.id, { onDelete: "cascade" }),
    action: text().notNull(),
    input: jsonb().notNull(),
    client: text(),
    clientRef: text(),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index().on(table.authorId, table.createdAt),
    uniqueIndex("inbox_held_sends_client_ref")
      .on(table.authorId, table.clientRef)
      .where(sql`${table.clientRef} is not null`),
    check(
      "inbox_held_sends_action",
      sql`${table.action} in ('send_message', 'reply_inbox', 'create_task', 'update_task', 'send_chat_message')`
    ),
  ]
)
