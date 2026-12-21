import { sql } from "drizzle-orm"
import {
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core"

import { user } from "@/lib/db/auth-schema"

// The names members call each other besides the ones Keycloak holds:
// nicknames (cindy, mike), a GitHub login, an English name. resolve_member
// reads them, so an agent told "send this to mike" finds the member. An
// alias belongs to one member: case aside, two members never share one.
export const memberAliases = pgTable(
  "member_aliases",
  {
    id: uuid().defaultRandom().primaryKey(),
    userId: uuid()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    alias: text().notNull(),
    createdBy: uuid().references(() => user.id, { onDelete: "set null" }),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("member_aliases_alias").on(sql`lower(${table.alias})`),
    index().on(table.userId),
    check(
      "member_aliases_alias_shape",
      sql`${table.alias} = btrim(${table.alias}) and char_length(${table.alias}) between 1 and 40 and ${table.alias} !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'`
    ),
  ]
)

// Every status/cohort change made to a member in Keycloak's /lab-member/*
// groups through the portal. targetUserId is null when the member has never
// signed in to the portal; targetName and targetUsername are snapshots.
export const memberStatusChanges = pgTable(
  "member_status_changes",
  {
    id: uuid().defaultRandom().primaryKey(),
    at: timestamp({ withTimezone: true }).defaultNow().notNull(),
    actorId: uuid().references(() => user.id, { onDelete: "set null" }),
    via: text().notNull(),
    targetKeycloakId: text().notNull(),
    targetUserId: uuid().references(() => user.id, { onDelete: "set null" }),
    targetName: text().notNull(),
    targetUsername: text().notNull(),
    beforeStatus: text(),
    afterStatus: text().notNull(),
    beforeCohort: integer(),
    afterCohort: integer(),
    note: text(),
    batchId: uuid(),
    outcome: text().notNull(),
    error: text(),
  },
  (table) => [
    index().on(table.at),
    index().on(table.targetKeycloakId),
    index().on(table.batchId),
    check(
      "member_status_changes_via",
      sql`${table.via} in ('web', 'mcp', 'api')`
    ),
    check(
      "member_status_changes_before_status",
      sql`${table.beforeStatus} is null or ${table.beforeStatus} in ('teacher', 'assistant', 'doctoral', 'master', 'undergrad', 'alumni')`
    ),
    check(
      "member_status_changes_after_status",
      sql`${table.afterStatus} in ('teacher', 'assistant', 'doctoral', 'master', 'undergrad', 'alumni')`
    ),
    check(
      "member_status_changes_before_cohort",
      sql`${table.beforeCohort} is null or ${table.beforeCohort} between 1 and 999`
    ),
    check(
      "member_status_changes_after_cohort",
      sql`${table.afterCohort} is null or ${table.afterCohort} between 1 and 999`
    ),
    check(
      "member_status_changes_note",
      sql`${table.note} is null or char_length(${table.note}) <= 200`
    ),
    check(
      "member_status_changes_outcome",
      sql`${table.outcome} in ('ok', 'partial', 'failed')`
    ),
  ]
)

// Offboarding checklist opened when a member transitions to alumni. At most
// one open offboarding per member at a time. completedAt is set automatically
// when every item reaches 'done' or 'kept'.
export const memberOffboardings = pgTable(
  "member_offboardings",
  {
    id: uuid().defaultRandom().primaryKey(),
    statusChangeId: uuid().references(() => memberStatusChanges.id, {
      onDelete: "set null",
    }),
    targetKeycloakId: text().notNull(),
    targetUserId: uuid().references(() => user.id, { onDelete: "set null" }),
    targetName: text().notNull(),
    targetUsername: text().notNull(),
    targetEmail: text(),
    startedBy: uuid().references(() => user.id, { onDelete: "set null" }),
    startedAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
    completedAt: timestamp({ withTimezone: true }),
    note: text(),
  },
  (table) => [
    uniqueIndex("member_offboardings_open_target")
      .on(table.targetKeycloakId)
      .where(sql`${table.completedAt} is null`),
    index().on(table.startedAt),
  ]
)

// Individual cross-app follow-up items inside an offboarding case.
export const memberOffboardingItems = pgTable(
  "member_offboarding_items",
  {
    id: uuid().defaultRandom().primaryKey(),
    offboardingId: uuid()
      .notNull()
      .references(() => memberOffboardings.id, { onDelete: "cascade" }),
    kind: text().notNull(),
    targetKey: text().notNull(),
    label: text().notNull(),
    detail: jsonb().$type<Record<string, unknown>>(),
    status: text().default("pending").notNull(),
    handledBy: uuid().references(() => user.id, { onDelete: "set null" }),
    handledAt: timestamp({ withTimezone: true }),
    error: text(),
  },
  (table) => [
    unique("member_offboarding_items_unique").on(
      table.offboardingId,
      table.kind,
      table.targetKey
    ),
    index().on(table.offboardingId),
    check(
      "member_offboarding_items_kind",
      sql`${table.kind} in ('mail_group_remove', 'mail_group_add', 'door_card', 'presenter', 'ssh_grant', 'admin_role', 'group_manager', 'application_notifiee', 'project_group')`
    ),
    check(
      "member_offboarding_items_status",
      sql`${table.status} in ('pending', 'done', 'kept', 'failed')`
    ),
  ]
)

// Default Google mailing list actions suggested/queued whenever a member
// graduates (e.g. remove from active lab lists, add to alumni list).
export const memberOffboardingMailRules = pgTable(
  "member_offboarding_mail_rules",
  {
    groupId: text().primaryKey(),
    action: text().notNull(),
    createdBy: uuid().references(() => user.id, { onDelete: "set null" }),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check(
      "member_offboarding_mail_rules_action",
      sql`${table.action} in ('remove', 'add')`
    ),
  ]
)
