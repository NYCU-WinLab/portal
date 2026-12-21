// The cloud's event log (issue 722). Not an action: the actions that change
// files call it inside their own transaction, like queueMail, so an event
// commits or rolls back with the change it records.
import { type Db } from "@/lib/db"
import { cloudEvents } from "@/lib/db/schema"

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
