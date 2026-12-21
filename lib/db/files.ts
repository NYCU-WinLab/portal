import { sql } from "drizzle-orm"
import {
  type AnyPgColumn,
  bigint,
  boolean,
  check,
  index,
  integer,
  pgSchema,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core"

import { user } from "@/lib/db/auth-schema"

// The lab's own cloud (issue 667). Names, folders and who may see them live
// here; the bytes live in storage behind the file service (files/), under
// object_id. Nothing here holds file content, and no name becomes a path.
export const cloudSchema = pgSchema("cloud")

/** Whose files: everything in the cloud is in one space. A member has one,
 * made at their first file. A project has one too (issue 786): group_id is
 * its Keycloak project group, and its files sit in one top folder that
 * carries the project's name. Other parts of the portal that keep files here
 * later point at nodes.id, with no cascade: a purge then stops rather than
 * break them. */
export const cloudSpaces = cloudSchema.table(
  "spaces",
  {
    id: uuid().defaultRandom().primaryKey(),
    // No cascade: deleting an account must not drop rows whose bytes stay.
    userId: uuid()
      .unique()
      .references(() => user.id),
    groupId: text().unique(),
    // A project's people, as the last sync read them from its group. Access
    // while it is open goes by the group itself; once archived, these are
    // the people who may still read it.
    memberIds: uuid()
      .array()
      .default(sql`'{}'::uuid[]`)
      .notNull(),
    // Who may archive the project, set by a portal admin; none: admins only.
    ownerId: uuid().references(() => user.id, { onDelete: "set null" }),
    // How much the project may hold; null: the default (FILES_PROJECT_GB).
    quotaBytes: bigint({ mode: "number" }),
    // Read only and out of everyday lists. archived_by is who did it, or
    // null when the group left Keycloak and the sync did: then the group
    // coming back brings it back, as it does the chat channel.
    archivedAt: timestamp({ withTimezone: true }),
    archivedBy: uuid(),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check(
      "spaces_whose",
      sql`(${table.userId} is null) <> (${table.groupId} is null)`
    ),
  ]
)

/** One file or folder. space_id is the same for a whole tree: what someone
 * adds to a shared folder goes to that folder's space; created_by keeps who.
 * trashed_at is set only on the row that was deleted; what is inside it is
 * in the trash because a folder above it is. */
export const cloudNodes = cloudSchema.table(
  "nodes",
  {
    id: uuid().defaultRandom().primaryKey(),
    spaceId: uuid()
      .notNull()
      .references(() => cloudSpaces.id),
    parentId: uuid().references((): AnyPgColumn => cloudNodes.id),
    kind: text().notNull(),
    name: text().notNull(),
    objectId: text().unique(),
    size: bigint({ mode: "number" }).default(0).notNull(),
    sha256: text(),
    createdBy: uuid().references(() => user.id, { onDelete: "set null" }),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
    trashedAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    // One name per folder, whatever its case; the top folder is the space.
    uniqueIndex("nodes_name")
      .on(
        sql`coalesce(${table.parentId}, ${table.spaceId})`,
        sql`lower(${table.name})`
      )
      .where(sql`${table.trashedAt} is null`),
    index().on(table.parentId),
    index().on(table.spaceId),
    check("nodes_kind", sql`${table.kind} in ('folder', 'file')`),
    check(
      "nodes_name_length",
      sql`char_length(${table.name}) between 1 and 255`
    ),
    check(
      "nodes_object",
      sql`(${table.kind} = 'file') = (${table.objectId} is not null and ${table.sha256} is not null)`
    ),
  ]
)

/** An upload that has not finished. id becomes the file's object_id. */
export const cloudUploads = cloudSchema.table(
  "uploads",
  {
    id: text().primaryKey(),
    userId: uuid()
      .notNull()
      .references(() => user.id),
    spaceId: uuid()
      .notNull()
      .references(() => cloudSpaces.id),
    parentId: uuid().references(() => cloudNodes.id),
    name: text().notNull(),
    size: bigint({ mode: "number" }).notNull(),
    // From the network drive: the file takes exactly this name, and a file
    // that has it gets these bytes, its earlier ones going to the trash.
    replace: boolean().default(false).notNull(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index().on(table.spaceId),
    index().on(table.parentId),
    index().on(table.expiresAt),
    check("uploads_id", sql`${table.id} ~ '^[0-9a-f]{32}$'`),
  ]
)

/** Who else may use a file or folder, and everything in it: a member, or a
 * Keycloak project group by its id, which a rename keeps. */
export const cloudShares = cloudSchema.table(
  "shares",
  {
    id: uuid().defaultRandom().primaryKey(),
    nodeId: uuid()
      .notNull()
      .references(() => cloudNodes.id, { onDelete: "cascade" }),
    userId: uuid().references(() => user.id, { onDelete: "cascade" }),
    groupId: text(),
    role: text().notNull(),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique("shares_user").on(table.nodeId, table.userId),
    unique("shares_group").on(table.nodeId, table.groupId),
    index().on(table.userId),
    index().on(table.groupId),
    check("shares_role", sql`${table.role} in ('viewer', 'editor')`),
    check(
      "shares_who",
      sql`(${table.userId} is null) <> (${table.groupId} is null)`
    ),
  ]
)

/** Warnings already given, so each is given once until it clears: "space"
 * while the cloud is over its warning line. */
export const cloudWarnings = cloudSchema.table("warnings", {
  key: text().primaryKey(),
  raisedAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
})

/** A link anyone can open, read only. The token is the id with an HMAC
 * (lib/files.ts), so it is not stored: a copy of this table opens nothing. */
export const cloudLinks = cloudSchema.table("links", {
  id: uuid().defaultRandom().primaryKey(),
  nodeId: uuid()
    .notNull()
    .unique()
    .references(() => cloudNodes.id, { onDelete: "cascade" }),
  expiresAt: timestamp({ withTimezone: true }).notNull(),
  createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
})

/** One row per download or link open, kept 30 days (issue 737), so usage can
 * be counted later. user_id is the member who downloaded; a link has no
 * member. No cascade: the row is only a count and ages out by itself. */
export const cloudAccessEvents = cloudSchema.table(
  "access_events",
  {
    id: uuid().defaultRandom().primaryKey(),
    kind: text().notNull(),
    userId: uuid(),
    linkId: uuid(),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index().on(table.userId, table.createdAt),
    index().on(table.linkId, table.createdAt),
    index().on(table.createdAt),
    check(
      "access_events_kind",
      sql`${table.kind} in ('download', 'link_open', 'link_download')`
    ),
  ]
)

/** What happened in the cloud, kept 365 days. node_id has no foreign key
 * because a purge deletes the node; node_name and space_id say what and
 * where it was. actor_id is null for an anonymous link open. */
export const cloudEvents = cloudSchema.table(
  "events",
  {
    id: uuid().defaultRandom().primaryKey(),
    at: timestamp({ withTimezone: true }).defaultNow().notNull(),
    kind: text().notNull(),
    actorId: uuid().references(() => user.id, { onDelete: "set null" }),
    nodeId: uuid().notNull(),
    nodeName: text().notNull(),
    spaceId: uuid().notNull(),
    detail: text(),
  },
  (table) => [
    index().on(table.spaceId, table.at.desc()),
    index().on(table.actorId, table.at.desc()),
    index().on(table.at),
    check(
      "events_kind",
      sql`${table.kind} in ('upload', 'download', 'share', 'unshare', 'link_open', 'move', 'delete', 'restore')`
    ),
  ]
)

/** A member's password for the cloud as a network drive (issue 720), one
 * per device. Finder, Explorer and the Files app cannot sign in through
 * Keycloak, so they send this with the member's user name. It reaches only
 * the files the member reaches on /cloud, and nothing else of the portal.
 * Only its SHA-256 is kept: it is 100 random bits, so a fast hash is enough.
 * A revoked one stays, so the list shows when it stopped. */
export const cloudDrivePasswords = cloudSchema.table(
  "drive_passwords",
  {
    id: uuid().defaultRandom().primaryKey(),
    userId: uuid()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: text().notNull(),
    tokenHash: text().notNull().unique(),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
    lastUsedAt: timestamp({ withTimezone: true }),
    revokedAt: timestamp({ withTimezone: true }),
  },
  (table) => [index().on(table.userId)]
)

/** The words inside a file, so search finds it by them (issue 785). One row
 * per file the indexer has read, for the bytes with this sha256: a file
 * whose sha256 differs is read again. Only the member's own search reads
 * body, after it checked they may open the file; it never goes to a log.
 * state says why there is no text: no_text (a scan, or nothing written),
 * too_large (not read), timeout or failed (read, gave up). */
export const cloudTexts = cloudSchema.table(
  "texts",
  {
    nodeId: uuid()
      .primaryKey()
      .references(() => cloudNodes.id, { onDelete: "cascade" }),
    sha256: text().notNull(),
    state: text().notNull(),
    body: text().notNull().default(""),
    indexedAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
    // Failed or timeout reads are tried again (issue 796): how many have
    // failed for these bytes, and when the next try is due.
    attempts: integer().notNull().default(0),
    retryAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    // ILIKE on the body: Chinese has no spaces between words, so a word is
    // found as a substring; the trigram index speeds up 3 characters or more.
    index("texts_body_trgm").using("gin", sql`${table.body} gin_trgm_ops`),
    check(
      "texts_state",
      sql`${table.state} in ('indexed', 'no_text', 'too_large', 'timeout', 'failed')`
    ),
  ]
)
