import { and, count, eq, gte, inArray, lt, sql } from "drizzle-orm"

import { queueMail } from "@/lib/actions/mail"
import { db, type Db } from "@/lib/db"
import {
  admins,
  cloudAccessEvents as events,
  cloudWarnings as warnings,
  user,
} from "@/lib/db/schema"
import { mailBody } from "@/lib/mail-body"
import { emitErrorLog } from "@/lib/otel"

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

/** The alert needs at least this many events in the last hour... */
const VOLUME_MIN = 200
/** ...and more than this many times the hourly average of the 7 days before. */
const VOLUME_TIMES = 5
/** The average never counts as less than this per hour. */
const VOLUME_FLOOR = 10
const WEEK_HOURS = 7 * 24

/** Adds one row, and removes a few rows older than 30 days. Then checks the
 * volume; a failed check never fails the download. */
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
  await checkVolume().catch((error) =>
    emitErrorLog(error, { "cloud.check": "volume" })
  )
}

/** After an access was recorded: when the last hour holds a spike, mails the
 * portal admins once (counts only), and gets ready to do it again when the
 * hour is back under the line. */
export async function checkVolume() {
  const now = Date.now()
  const hourAgo = new Date(now - 3600e3)
  const [recent, week] = await Promise.all([
    db
      .select({ n: count() })
      .from(events)
      .where(gte(events.createdAt, hourAgo)),
    db
      .select({ n: count() })
      .from(events)
      .where(
        and(
          gte(events.createdAt, new Date(now - 7 * 24 * 3600e3 - 3600e3)),
          lt(events.createdAt, hourAgo)
        )
      ),
  ])
  const last = recent[0].n
  const average = Math.max(week[0].n / WEEK_HOURS, VOLUME_FLOOR)
  if (!(last >= VOLUME_MIN && last > VOLUME_TIMES * average)) {
    await db.delete(warnings).where(eq(warnings.key, "volume"))
    return
  }
  const warned = await db.transaction(async (tx) => {
    const [first] = await tx
      .insert(warnings)
      .values({ key: "volume" })
      .onConflictDoNothing()
      .returning()
    if (!first) return false
    const people = await tx
      .select({ email: user.email })
      .from(user)
      .where(
        inArray(
          user.id,
          tx
            .select({ id: admins.userId })
            .from(admins)
            .where(eq(admins.app, "portal"))
        )
      )
    await queueMail(tx, {
      kind: "cloud_volume",
      to: people.map((p) => p.email),
      subject: `[WinLab 雲端] 一小時內有 ${last} 次下載`,
      ...mailBody({
        title: "雲端下載量突然變多",
        rows: [
          ["最近一小時", String(last)],
          ["過去 7 天每小時平均", average.toFixed(1)],
        ],
        paragraphs: ["只列次數，不含檔名。請管理員確認是否正常。"],
        action: {
          label: "查看雲端",
          url: `${process.env.BETTER_AUTH_URL}/cloud`,
        },
      }),
    })
    return true
  })
  if (warned)
    emitErrorLog(new Error("cloud download volume jumped"), {
      "cloud.access_last_hour": last,
      "cloud.access_hourly_average": Math.round(average),
    })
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
