import { sql } from "drizzle-orm"
import {
  boolean,
  check,
  index,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core"

import { agentKeys, agents } from "@/lib/db/chat"
import { sshServices } from "@/lib/db/keys"

// Whether an agent may get SSH certificates from the lab CA (issue 826).
// No row is off, which is how every agent starts. source_addresses are
// networks in CIDR form; empty lets it connect from anywhere.
export const agentSsh = pgTable("agent_ssh", {
  agentId: uuid()
    .primaryKey()
    .references(() => agents.id, { onDelete: "cascade" }),
  enabled: boolean().notNull(),
  sourceAddresses: text().array().notNull(),
  updatedAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
})

// The services its owner picked for it. The owner's own access is asked
// again for every certificate and every list a machine reads.
export const agentSshServices = pgTable(
  "agent_ssh_services",
  {
    agentId: uuid()
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    serviceId: uuid()
      .notNull()
      .references(() => sshServices.id, { onDelete: "cascade" }),
  },
  (table) => [
    primaryKey({ columns: [table.agentId, table.serviceId] }),
    index().on(table.serviceId),
  ]
)

// Every certificate an agent asked for, given or refused; its owner reads
// it. The id is in the certificate's key id, so a line in a machine's log
// leads back here. While pending, the row is what the CA's webhook compares
// the finished certificate with: public_key_hash is there only until then.
export const agentSshCertificates = pgTable(
  "agent_ssh_certificates",
  {
    id: uuid().defaultRandom().primaryKey(),
    agentId: uuid()
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    keyId: uuid().references(() => agentKeys.id, { onDelete: "set null" }),
    at: timestamp({ withTimezone: true }).defaultNow().notNull(),
    // pending, then authorized (the CA asked and was told yes), then issued.
    status: text().notNull(),
    reason: text(),
    owner: text(),
    services: text().array().notNull(),
    sourceAddresses: text().array().notNull(),
    publicKeyHash: text(),
    validAfter: timestamp({ withTimezone: true }),
    validBefore: timestamp({ withTimezone: true }),
  },
  (table) => [
    index().on(table.agentId, table.at),
    check(
      "agent_ssh_certificates_status",
      sql`${table.status} in ('pending', 'authorized', 'issued', 'refused')`
    ),
  ]
)
