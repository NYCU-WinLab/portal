import { pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core"

import { user } from "@/lib/db/auth-schema"

// A member's own Nextcloud account, linked through Nextcloud's OAuth2 so
// /cloud reads their files as them (lib/nextcloud.ts). Both tokens are
// sealed (lib/calendar-crypto.ts), never stored in the clear. nextcloudUser
// is the user id Nextcloud named in the token answer, and it must be the
// member's own keycloak-<sub>.
export const nextcloudLinks = pgTable("nextcloud_links", {
  userId: uuid()
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  nextcloudUser: text().notNull(),
  accessToken: text().notNull(),
  refreshToken: text().notNull(),
  expiresAt: timestamp({ withTimezone: true }).notNull(),
  createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
})
