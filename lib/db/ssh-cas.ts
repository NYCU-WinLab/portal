import { sql } from "drizzle-orm"
import {
  check,
  index,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core"

import { user } from "@/lib/db/auth-schema"
import { sshServices } from "@/lib/db/keys"

// A member's own SSH CA (issue 838, lib/ssh-ca.ts). What a row lets in never
// changes: another principal, address or service is a new row, which waits
// (confirmed_at null) until its member confirms it on the page and then
// takes the old one's place. So what they read is what they confirm.
export const sshCas = pgTable(
  "ssh_cas",
  {
    id: uuid().defaultRandom().primaryKey(),
    userId: uuid()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    label: text().notNull(),
    description: text(),
    type: text().notNull(),
    blob: text().notNull(),
    fingerprint: text().notNull(),
    principals: text().array().notNull(),
    sourceAddresses: text().array().notNull(),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
    confirmedAt: timestamp({ withTimezone: true }),
    /** Moves on while the member uses the portal in a browser. */
    expiresAt: timestamp({ withTimezone: true }),
    remindedAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    uniqueIndex("ssh_cas_confirmed")
      .on(table.fingerprint)
      .where(sql`${table.confirmedAt} is not null`),
    uniqueIndex("ssh_cas_waiting")
      .on(table.userId, table.fingerprint)
      .where(sql`${table.confirmedAt} is null`),
    index().on(table.userId),
    check(
      "ssh_cas_limited",
      sql`cardinality(${table.principals}) > 0 and cardinality(${table.sourceAddresses}) > 0`
    ),
    check(
      "ssh_cas_expires",
      sql`(${table.confirmedAt} is null) = (${table.expiresAt} is null)`
    ),
  ]
)

export const sshCaServices = pgTable(
  "ssh_ca_services",
  {
    caId: uuid()
      .notNull()
      .references(() => sshCas.id, { onDelete: "cascade" }),
    serviceId: uuid()
      .notNull()
      .references(() => sshServices.id, { onDelete: "cascade" }),
  },
  (table) => [
    primaryKey({ columns: [table.caId, table.serviceId] }),
    index().on(table.serviceId),
  ]
)
