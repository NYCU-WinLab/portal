import { sql } from "drizzle-orm"
import {
  bigserial,
  check,
  index,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core"

import { user } from "@/lib/db/auth-schema"

// Web push (issue 518): a member's devices and what waits to be pushed to
// them. A browser's subscription belongs to the member who last signed in
// on it; endpoint is unique, so a second member subscribing on the same
// browser takes the row over.

/** One browser that agreed to notifications: where to push and its keys. */
export const pushSubscriptions = pgTable(
  "push_subscriptions",
  {
    id: uuid().defaultRandom().primaryKey(),
    userId: uuid()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    endpoint: text().notNull().unique(),
    p256dh: text().notNull(),
    auth: text().notNull(),
    /** What the member sees in the list: "iPhone", "Chrome，macOS". */
    device: text().notNull(),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
    lastSuccessAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    index().on(table.userId),
    check(
      "push_subscriptions_endpoint",
      sql`${table.endpoint} like 'https://%'`
    ),
  ]
)

/** One install of the lab's iOS app that agreed to notifications (APNs).
 * token is the app's device token, voip_token its PushKit token for
 * incoming calls (null until the app has one); server is the APNs server
 * the build talks to. Like a browser, an install belongs to the member who
 * last registered it. */
export const apnsDevices = pgTable(
  "apns_devices",
  {
    id: uuid().defaultRandom().primaryKey(),
    userId: uuid()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    token: text().notNull().unique(),
    voipToken: text().unique(),
    /** WidgetKit's token for the app's widgets (issue 827), from the widget
     * extension; null while the phone shows none. */
    widgetToken: text().unique(),
    /** What the widgets showed as of the last widget push, as a hash, and
     * when that push was tried. */
    widgetState: text(),
    widgetPushedAt: timestamp({ withTimezone: true }),
    server: text().notNull(),
    device: text().notNull(),
    // The Keycloak session (sid) of the app's sign-in. Once it ends (revoked,
    // or signed out where the app could not say so) the phone gets no more
    // pushes. Null for a row from before this column: no check.
    sessionId: text(),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
    lastSuccessAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    index().on(table.userId),
    check(
      "apns_devices_server",
      sql`${table.server} in ('sandbox', 'production')`
    ),
  ]
)

/** A push waiting to go out, queued in the transaction that caused it and
 * deleted once tried. The text is read when it is sent, so a message
 * deleted or read meanwhile is not pushed. */
export const pushQueue = pgTable(
  "push_queue",
  {
    id: bigserial({ mode: "number" }).primaryKey(),
    userId: uuid()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    kind: text().notNull(),
    /** The chat message (dm, mention, task) or the announcement. */
    refId: uuid().notNull(),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("push_queue_once").on(table.userId, table.refId),
    check(
      "push_queue_kind",
      sql`${table.kind} in ('dm', 'mention', 'task', 'announcement')`
    ),
  ]
)

/** A member whose unread count may have dropped somewhere other than the
 * iOS app (issue 801): their phones get a badge-only push with the new
 * count once due_at passes. One row per member, so a burst of reads within
 * a few seconds sends one push. */
export const apnsBadgeQueue = pgTable("apns_badge_queue", {
  userId: uuid()
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  dueAt: timestamp({ withTimezone: true }).notNull(),
})

/** A member whose widgets may show something old (issue 827): once due_at
 * passes, what they show is compared with the last widget push, and only a
 * difference is pushed. One row per member, so a burst is one comparison. */
export const apnsWidgetQueue = pgTable("apns_widget_queue", {
  userId: uuid()
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  dueAt: timestamp({ withTimezone: true }).notNull(),
})
