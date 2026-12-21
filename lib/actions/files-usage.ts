import { and, count, eq, gte, inArray, lt, sql } from "drizzle-orm"

import { db, type Db } from "@/lib/db"
import { cloudAccessEvents as events } from "@/lib/db/schema"

// How often files are downloaded and links opened (issue 737). Counted in
// Postgres here, not in the file service, which has no database.

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0]

export type AccessKind = "download" | "link_open" | "link_download"

/** Downloads one member may start per rolling hour (issue 738). */
export const DOWNLOADS_PER_HOUR = 100

/** Opens and file downloads one share link allows per rolling hour (issue 739). */
export const LINK_OPENS_PER_HOUR = 300
export const LINK_DOWNLOADS_PER_HOUR = 100

const KEEP_DAYS = 30
/** Old rows a single insert removes at most, so it stays cheap. */
const PRUNE_BATCH = 100

/** Adds one row, and removes a few rows older than 30 days. */
export async function recordAccess(
  tx: Tx | Db,
  event: { kind: AccessKind; userId?: string | null; linkId?: string | null }
) {
  await tx.insert(events).values({
    kind: event.kind,
    userId: event.userId ?? null,
    linkId: event.linkId ?? null,
  })
  const old = tx
    .select({ id: events.id })
    .from(events)
    .where(lt(events.createdAt, new Date(Date.now() - KEEP_DAYS * 24 * 3600e3)))
    .limit(PRUNE_BATCH)
  await tx.delete(events).where(inArray(events.id, old))
}

/** How many events of these kinds a member or a link had since a time. */
export async function countAccess(query: {
  userId?: string
  linkId?: string
  kind: AccessKind | AccessKind[]
  since: Date
}) {
  const kinds = Array.isArray(query.kind) ? query.kind : [query.kind]
  const who = query.userId
    ? eq(events.userId, query.userId)
    : query.linkId
      ? eq(events.linkId, query.linkId)
      : sql`false`
  const [row] = await db
    .select({ n: count() })
    .from(events)
    .where(
      and(who, inArray(events.kind, kinds), gte(events.createdAt, query.since))
    )
  return row.n
}
