// The cloud's event log (issue 722). recordFileEvent is not an action: the
// actions that change files call it inside their own transaction, like
// queueMail, so an event commits or rolls back with the change it records.
// listFileEvents is the member's read of it.
import { and, desc, eq, lt, or } from "drizzle-orm"
import { z } from "zod"

import { defineAction } from "@/lib/actions/define"
import { requireCloud } from "@/lib/actions/files"
import { db, type Db } from "@/lib/db"
import { cloudEvents, cloudSpaces as spaces, user } from "@/lib/db/schema"

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0]

export type FileEventKind =
  | "upload"
  | "download"
  | "share"
  | "unshare"
  | "link_open"
  | "move"
  | "delete"
  | "restore"

export type FileEvent = {
  kind: FileEventKind
  /** Null for an anonymous link open. */
  actorId: string | null
  nodeId: string
  /** The name at that time. */
  nodeName: string
  spaceId: string
  /** For example the target folder or the person shared with. */
  detail?: string | null
}

/** Writes one event; pass the action's transaction. Returns its id. */
export async function recordFileEvent(tx: Db | Tx, event: FileEvent) {
  const [row] = await tx
    .insert(cloudEvents)
    .values({ ...event, detail: event.detail ?? null })
    .returning({ id: cloudEvents.id })
  return row.id
}

const PAGE = 50

/** A member's events: everything in their own space, whoever did it, and what
 * they did elsewhere. Never another member's space. Newest first, with a
 * cursor on `at`. */
export const listFileEvents = defineAction({
  name: "list_file_events",
  title: "檔案動態",
  description: `Events on the member's own files in the lab's own cloud (kind: upload, download, share, unshare, link_open, move, delete, restore), newest first, ${PAGE} per page: events in their own space by anyone, and what they did in other spaces. Each has id, at, kind, node_name, actor_name (null for an anonymous link open), detail and whether it is the member's own act. Pass next_cursor as cursor for the next page.`,
  kind: "query",
  input: z.object({
    cursor: z.iso
      .datetime()
      .optional()
      .describe("The next_cursor of the previous page."),
  }),
  run: async (actor, { cursor }) => {
    requireCloud(actor)
    const [space] = await db
      .select({ id: spaces.id })
      .from(spaces)
      .where(eq(spaces.userId, actor.userId))
    const mine = or(
      eq(cloudEvents.actorId, actor.userId),
      space ? eq(cloudEvents.spaceId, space.id) : undefined
    )
    const rows = await db
      .select({
        id: cloudEvents.id,
        at: cloudEvents.at,
        kind: cloudEvents.kind,
        node_name: cloudEvents.nodeName,
        actor_id: cloudEvents.actorId,
        actor_name: user.name,
        detail: cloudEvents.detail,
      })
      .from(cloudEvents)
      .leftJoin(user, eq(user.id, cloudEvents.actorId))
      .where(
        and(mine, cursor ? lt(cloudEvents.at, new Date(cursor)) : undefined)
      )
      .orderBy(desc(cloudEvents.at), desc(cloudEvents.id))
      .limit(PAGE + 1)
    const page = rows.slice(0, PAGE)
    return {
      events: page.map(({ actor_id, ...e }) => ({
        ...e,
        own: actor_id === actor.userId,
      })),
      next_cursor: rows.length > PAGE ? page[PAGE - 1].at.toISOString() : null,
    }
  },
})
