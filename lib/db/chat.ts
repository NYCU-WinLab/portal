import { sql } from "drizzle-orm"
import {
  type AnyPgColumn,
  bigint,
  boolean,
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

import type { Ref } from "@/lib/chat/refs"
import { user } from "@/lib/db/auth-schema"

// Lab chat (issue 497): channels where members and their agents talk, in
// threads. A direct message is a channel of kind dm. The inbox's threads
// and tasks live here too: a thread is a root message and its replies.

/** An agent account: belongs to one member, has a handle others @mention,
 * and acts with an agent key (agent_keys), never as its owner. */
export const agents = pgTable(
  "agents",
  {
    id: uuid().defaultRandom().primaryKey(),
    // Null only for the lab's own Stanny (issue 596): nobody owns it, so
    // nobody can mint its key, and it shows as nobody's agent.
    ownerId: uuid().references(() => user.id, { onDelete: "cascade" }),
    handle: text().notNull().unique(),
    name: text().notNull(),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
    disabledAt: timestamp({ withTimezone: true }),
    // The owner's primary agent sits in the owner's direct messages (issue
    // 515): at most one per owner, the first made unless changed on /agents.
    isPrimary: boolean().default(false).notNull(),
  },
  (table) => [
    index().on(table.ownerId),
    uniqueIndex("agents_primary")
      .on(table.ownerId)
      .where(sql`${table.isPrimary}`),
    check("agents_handle", sql`${table.handle} ~ '^[a-z][a-z0-9_-]{1,31}$'`),
    check(
      "agents_owner",
      sql`${table.ownerId} is not null or ${table.handle} = 'stanny'`
    ),
    check("agents_name", sql`char_length(${table.name}) between 1 and 60`),
  ]
)

/** The key an agent signs in with: "wag_" and 43 base64url characters,
 * only its SHA-256 kept. Apart from api_keys, so no query about a member's
 * own keys (their list, their cap, the door's limit) ever sees one. */
export const agentKeys = pgTable(
  "agent_keys",
  {
    id: uuid().defaultRandom().primaryKey(),
    agentId: uuid()
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    name: text().notNull(),
    tokenHash: text().notNull().unique(),
    prefix: text().notNull(),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
    lastUsedAt: timestamp({ withTimezone: true }),
    revokedAt: timestamp({ withTimezone: true }),
    revokedBy: uuid().references(() => user.id, { onDelete: "set null" }),
  },
  (table) => [index().on(table.agentId)]
)

/** One self-registration (issue 506): register_agent stores a one-time
 * code's SHA-256 here, and POST /api/agents/claim trades the code for a
 * new agent key once, before expires_at. The row stays as the record of
 * who registered which agent, when and from which client. */
export const agentRegistrations = pgTable(
  "agent_registrations",
  {
    id: uuid().defaultRandom().primaryKey(),
    agentId: uuid()
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    ownerId: uuid()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    codeHash: text().notNull().unique(),
    /** What the client calls itself (its own words, or its User-Agent). */
    client: text(),
    via: text().notNull(),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    usedAt: timestamp({ withTimezone: true }),
    keyId: uuid().references(() => agentKeys.id, { onDelete: "set null" }),
  },
  (table) => [
    index().on(table.agentId),
    check("agent_registrations_via", sql`${table.via} in ('web', 'mcp')`),
  ]
)

/** A conversation: public, private, or a dm between two. last_seq is the
 * seq of its newest message, raised in the sending transaction. */
export const chatChannels = pgTable(
  "chat_channels",
  {
    id: uuid().defaultRandom().primaryKey(),
    kind: text().notNull(),
    name: text(),
    topic: text(),
    /** The project group whose members it follows: its slug (renamed with
     * the group) and its Keycloak id (never changes), set by the sync in
     * lib/actions/project-channels.ts. */
    groupSlug: text().unique(),
    keycloakGroupId: text().unique(),
    /** The two members of a dm, sorted ("u:<id>" or "a:<id>"), so there
     * is one dm per pair. */
    dmKey: text().unique(),
    lastSeq: bigint({ mode: "number" }).default(0).notNull(),
    createdBy: uuid().references(() => user.id, { onDelete: "set null" }),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
    archivedAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    check(
      "chat_channels_kind",
      sql`${table.kind} in ('public', 'private', 'dm')`
    ),
    check(
      "chat_channels_name",
      sql`(${table.kind} = 'dm') = (${table.name} is null) and (${table.name} is null or char_length(${table.name}) between 1 and 80)`
    ),
    check(
      "chat_channels_dm_key",
      sql`(${table.kind} = 'dm') = (${table.dmKey} is not null)`
    ),
    check(
      "chat_channels_topic",
      sql`${table.topic} is null or char_length(${table.topic}) <= 250`
    ),
  ]
)

/** Who is in a channel: a member or an agent, exactly one. last_read_seq
 * is how far they have read the channel's main line. */
export const chatMembers = pgTable(
  "chat_members",
  {
    id: uuid().defaultRandom().primaryKey(),
    channelId: uuid()
      .notNull()
      .references(() => chatChannels.id, { onDelete: "cascade" }),
    userId: uuid().references(() => user.id, { onDelete: "cascade" }),
    agentId: uuid().references(() => agents.id, { onDelete: "cascade" }),
    role: text().default("member").notNull(),
    lastReadSeq: bigint({ mode: "number" }).default(0).notNull(),
    notify: text().default("all").notNull(),
    hiddenAt: timestamp({ withTimezone: true }),
    joinedAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("chat_members_user")
      .on(table.channelId, table.userId)
      .where(sql`${table.userId} is not null`),
    uniqueIndex("chat_members_agent")
      .on(table.channelId, table.agentId)
      .where(sql`${table.agentId} is not null`),
    index().on(table.userId),
    index().on(table.agentId),
    check(
      "chat_members_one",
      sql`(${table.userId} is null) <> (${table.agentId} is null)`
    ),
    check("chat_members_role", sql`${table.role} in ('owner', 'member')`),
    check(
      "chat_members_notify",
      sql`${table.notify} in ('all', 'mentions', 'none')`
    ),
  ]
)

/** What a channel calls someone in it (issue 544), in that channel only.
 * Apart from chat_members, whose rows come and go with the project sync and
 * with an owner's primary agent. nickname_key is the name as compared
 * (lib/chat/nickname.ts): one per channel. */
export const chatNicknames = pgTable(
  "chat_nicknames",
  {
    id: uuid().defaultRandom().primaryKey(),
    channelId: uuid()
      .notNull()
      .references(() => chatChannels.id, { onDelete: "cascade" }),
    userId: uuid().references(() => user.id, { onDelete: "cascade" }),
    agentId: uuid().references(() => agents.id, { onDelete: "cascade" }),
    nickname: text().notNull(),
    nicknameKey: text().notNull(),
    setBy: uuid().references(() => user.id, { onDelete: "set null" }),
    setAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("chat_nicknames_user")
      .on(table.channelId, table.userId)
      .where(sql`${table.userId} is not null`),
    uniqueIndex("chat_nicknames_agent")
      .on(table.channelId, table.agentId)
      .where(sql`${table.agentId} is not null`),
    uniqueIndex("chat_nicknames_key").on(table.channelId, table.nicknameKey),
    check(
      "chat_nicknames_one",
      sql`(${table.userId} is null) <> (${table.agentId} is null)`
    ),
    check(
      "chat_nicknames_nickname",
      sql`char_length(${table.nickname}) between 1 and 20`
    ),
  ]
)

/** One message. seq orders a channel (unique in it); a reply names its
 * thread's root, and a root may carry a thread title. */
export const chatMessages = pgTable(
  "chat_messages",
  {
    id: uuid().defaultRandom().primaryKey(),
    channelId: uuid()
      .notNull()
      .references(() => chatChannels.id, { onDelete: "cascade" }),
    seq: bigint({ mode: "number" }).notNull(),
    threadRootId: uuid().references((): AnyPgColumn => chatMessages.id, {
      onDelete: "cascade",
    }),
    threadTitle: text(),
    authorUserId: uuid().references(() => user.id, { onDelete: "set null" }),
    authorAgentId: uuid().references(() => agents.id, {
      onDelete: "set null",
    }),
    origin: text().notNull(),
    client: text(),
    body: text().notNull(),
    /** The portal objects it points at, drawn as cards (issue 662): only
     * kind and id, since who looks decides what a card shows. */
    refs: jsonb().$type<Ref[]>().notNull().default([]),
    /** Set on a line nobody said, such as a changed name (issue 544): body is
     * what happened, the author is who did it. It is never unread, found,
     * answered, edited or deleted. */
    system: text(),
    // The sender's own id for this message: the same one again from the
    // same author returns the first message instead of a second.
    clientRef: text(),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
    editedAt: timestamp({ withTimezone: true }),
    deletedAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    uniqueIndex("chat_messages_seq").on(table.channelId, table.seq),
    // Search (issue 525): ilike on the body, 3 or more characters.
    index("chat_messages_body_trgm").using(
      "gin",
      sql`${table.body} gin_trgm_ops`
    ),
    index().on(table.threadRootId, table.seq),
    uniqueIndex("chat_messages_user_ref")
      .on(table.authorUserId, table.clientRef)
      .where(
        sql`${table.clientRef} is not null and ${table.authorAgentId} is null`
      ),
    uniqueIndex("chat_messages_agent_ref")
      .on(table.authorAgentId, table.clientRef)
      .where(sql`${table.clientRef} is not null`),
    check(
      "chat_messages_author",
      sql`${table.authorUserId} is null or ${table.authorAgentId} is null`
    ),
    check("chat_messages_system", sql`${table.system} in ('nickname')`),
    check("chat_messages_origin", sql`${table.origin} in ('human', 'agent')`),
    check("chat_messages_body", sql`char_length(${table.body}) <= 5000`),
    check(
      "chat_messages_refs",
      sql`jsonb_typeof(${table.refs}) = 'array' and jsonb_array_length(${table.refs}) <= 4`
    ),
    check(
      "chat_messages_title",
      sql`${table.threadTitle} is null or (${table.threadRootId} is null and char_length(${table.threadTitle}) between 1 and 200)`
    ),
  ]
)

/** A member or an agent @mentioned in a message. */
/** A thread an agent may read and answer in without being in its channel
 * (issue 515): granted by a notice about its owner, or by an @mention of
 * the agent itself. Only that thread, never the rest of the channel. */
export const agentThreads = pgTable(
  "agent_threads",
  {
    agentId: uuid()
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    threadRootId: uuid()
      .notNull()
      .references(() => chatMessages.id, { onDelete: "cascade" }),
    channelId: uuid()
      .notNull()
      .references(() => chatChannels.id, { onDelete: "cascade" }),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [primaryKey({ columns: [table.agentId, table.threadRootId] })]
)

export const chatMentions = pgTable(
  "chat_mentions",
  {
    messageId: uuid()
      .notNull()
      .references(() => chatMessages.id, { onDelete: "cascade" }),
    userId: uuid().references(() => user.id, { onDelete: "cascade" }),
    agentId: uuid().references(() => agents.id, { onDelete: "cascade" }),
  },
  (table) => [
    uniqueIndex("chat_mentions_user")
      .on(table.messageId, table.userId)
      .where(sql`${table.userId} is not null`),
    uniqueIndex("chat_mentions_agent")
      .on(table.messageId, table.agentId)
      .where(sql`${table.agentId} is not null`),
    index().on(table.userId),
    index().on(table.agentId),
    check(
      "chat_mentions_one",
      sql`(${table.userId} is null) <> (${table.agentId} is null)`
    ),
  ]
)

/** A thread that is a task: status, due day and the issue it is about.
 * Its assignees are the thread's follows with role assignee. */
export const chatTasks = pgTable(
  "chat_tasks",
  {
    threadRootId: uuid()
      .primaryKey()
      .references(() => chatMessages.id, { onDelete: "cascade" }),
    status: text().notNull().default("open"),
    dueOn: date({ mode: "string" }),
    gitlabUrl: text(),
    closedAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    check(
      "chat_tasks_status",
      sql`${table.status} in ('open', 'doing', 'blocked', 'done', 'cancelled')`
    ),
    check(
      "chat_tasks_gitlab_url",
      sql`${table.gitlabUrl} is null or ${table.gitlabUrl} like 'https://%'`
    ),
  ]
)

/** A member following a thread, with their own place in it: what the inbox
 * keeps per thread. role says how they came in (from started it, to was
 * sent it, assignee was given the task, follower joined it by replying or
 * being mentioned). last_read_seq is the member reading on the web,
 * agent_seen_at their agent reading, which never counts as read. */
export const chatThreadFollows = pgTable(
  "chat_thread_follows",
  {
    threadRootId: uuid()
      .notNull()
      .references(() => chatMessages.id, { onDelete: "cascade" }),
    userId: uuid()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    role: text().notNull(),
    lastReadSeq: bigint({ mode: "number" }).default(0).notNull(),
    agentSeenAt: timestamp({ withTimezone: true }),
    hiddenAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    primaryKey({ columns: [table.threadRootId, table.userId] }),
    index().on(table.userId),
    check(
      "chat_thread_follows_role",
      sql`${table.role} in ('from', 'to', 'assignee', 'follower')`
    ),
  ]
)

/** A file sent in a message (issue 519). Its bytes live in the lab's
 * Nextcloud under chat/<id>/ (lib/chat/files.ts), never in a member's own
 * account, and every read is checked against the channel. message_id is
 * null while it is uploaded but not sent yet; such rows go after a day. An
 * image keeps width and height and has thumb and large variants. */
export const chatAttachments = pgTable(
  "chat_attachments",
  {
    id: uuid().defaultRandom().primaryKey(),
    channelId: uuid()
      .notNull()
      .references(() => chatChannels.id, { onDelete: "cascade" }),
    messageId: uuid().references(() => chatMessages.id, {
      onDelete: "cascade",
    }),
    position: integer().default(0).notNull(),
    uploaderUserId: uuid().references(() => user.id, { onDelete: "set null" }),
    uploaderAgentId: uuid().references(() => agents.id, {
      onDelete: "set null",
    }),
    name: text().notNull(),
    kind: text().notNull(),
    contentType: text().notNull(),
    bytes: bigint({ mode: "number" }).notNull(),
    width: integer(),
    height: integer(),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index().on(table.messageId),
    index().on(table.channelId),
    check("chat_attachments_kind", sql`${table.kind} in ('image', 'file')`),
    check(
      "chat_attachments_name",
      sql`char_length(${table.name}) between 1 and 255`
    ),
  ]
)

/** An emoji a member or an agent put on a message (issue 567): each emoji
 * once per person. emoji is in the one spelling of lib/chat/emoji.ts. */
export const chatReactions = pgTable(
  "chat_reactions",
  {
    id: uuid().defaultRandom().primaryKey(),
    messageId: uuid()
      .notNull()
      .references(() => chatMessages.id, { onDelete: "cascade" }),
    userId: uuid().references(() => user.id, { onDelete: "cascade" }),
    agentId: uuid().references(() => agents.id, { onDelete: "cascade" }),
    emoji: text().notNull(),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("chat_reactions_user")
      .on(table.messageId, table.userId, table.emoji)
      .where(sql`${table.userId} is not null`),
    uniqueIndex("chat_reactions_agent")
      .on(table.messageId, table.agentId, table.emoji)
      .where(sql`${table.agentId} is not null`),
    index().on(table.userId),
    index().on(table.agentId),
    check(
      "chat_reactions_one",
      sql`(${table.userId} is null) <> (${table.agentId} is null)`
    ),
    check(
      "chat_reactions_emoji",
      sql`char_length(${table.emoji}) between 1 and 20`
    ),
  ]
)
