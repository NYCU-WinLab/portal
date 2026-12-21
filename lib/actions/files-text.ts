import { eq, sql } from "drizzle-orm"

import {
  normalizeText,
  TEXT_NAME_PATTERN,
  textKindOf,
} from "@/lib/cloud-text/extract"
import { extractIsolated } from "@/lib/cloud-text/isolated"
import { db, type Db } from "@/lib/db"
import { cloudNodes as nodes, cloudTexts as texts } from "@/lib/db/schema"
import { filesConfigured, readObject } from "@/lib/files"
import { emitErrorLog } from "@/lib/otel"
import { Refusal } from "@/lib/refusal"

import type { Tx } from "@/lib/actions/files"

// Search by what is written in a cloud file (issue 785). The indexer reads
// each file whose text is missing or older than its bytes, in the server
// process but never in a member's request, and keeps the words in
// cloud.texts. Who may find a file is decided when someone searches
// (find_files), never here: this table only says what each file says.

/** Larger files are not read; their row says too_large. */
export const MAX_READ_BYTES = 50 * 1024 * 1024
/** A failed or timed out read is tried again after these minutes, one per
 * failure (5 min, 20 min, 80 min, about 5 h, about 21 h): 5 retries over
 * about a day, and a failure after the last one gives up for good. */
export const RETRY_MINUTES = [5, 20, 80, 320, 1280]
/** How often the indexer looks without being woken. */
const TICK_MS = 60_000

/** What a member is told about one file's text: indexed, pending (not read
 * yet), no_text (a scan, or nothing written), too_large, timeout or failed;
 * null for a kind that is never read. */
export async function textStateOf(node: {
  id: string
  name: string
  kind: string
  sha256: string | null
}) {
  if (node.kind !== "file" || !textKindOf(node.name)) return null
  const [row] = await db
    .select({ sha256: texts.sha256, state: texts.state })
    .from(texts)
    .where(eq(texts.nodeId, node.id))
  return row && row.sha256 === node.sha256 ? row.state : "pending"
}

/** Takes a deleted file, or a folder and everything in it, out of the index.
 * A restore puts it back: the indexer reads it again. */
export async function dropTexts(tx: Tx | Db, id: string) {
  await tx.execute(sql`
    with recursive down as (
      select id from ${nodes} where id = ${id}
      union all
      select c.id from ${nodes} c join down on c.parent_id = down.id
    )
    delete from ${texts} where node_id in (select id from down)`)
}

/** The search term as the stored text has it. */
export const textTerm = (term: string) => normalizeText(term).toLowerCase()

type Candidate = {
  id: string
  name: string
  object_id: string
  size: string
  sha256: string
  attempts: number
}

/** Reads one file and keeps its text: true when there was one to read,
 * false when every file is done or the storage is away. The advisory lock
 * keeps two servers (a deploy runs two for a minute) off the same file. */
async function indexOne(): Promise<boolean> {
  return db.transaction(async (tx) => {
    const { rows } = await tx.execute<Candidate>(sql`
      select n.id, n.name, n.object_id, n.size, n.sha256,
        coalesce(case when t.sha256 = n.sha256 then t.attempts end, 0) as attempts
      from ${nodes} n left join ${texts} t on t.node_id = n.id
      where n.kind = 'file' and n.trashed_at is null
        and (t.node_id is null or t.sha256 <> n.sha256
          or (t.state in ('failed', 'timeout')
            and t.attempts <= ${RETRY_MINUTES.length}
            and (t.retry_at is null or t.retry_at <= now())))
        and lower(n.name) ~ ${TEXT_NAME_PATTERN}
        and not exists (
          with recursive up as (
            select a.parent_id, a.trashed_at from ${nodes} a where a.id = n.parent_id
            union all
            select b.parent_id, b.trashed_at from ${nodes} b join up on b.id = up.parent_id
          )
          select 1 from up where trashed_at is not null
        )
      order by n.updated_at desc
      limit 20`)
    for (const file of rows) {
      const lock = await tx.execute<{ ok: boolean }>(
        sql`select pg_try_advisory_xact_lock(hashtextextended(${`cloud-text:${file.id}`}, 0)) as ok`
      )
      if (!lock.rows[0].ok) continue
      const kind = textKindOf(file.name)!
      let found: { state: string; text: string }
      if (Number(file.size) > MAX_READ_BYTES)
        found = { state: "too_large", text: "" }
      else {
        // The storage away (a Refusal) is not the file's fault: try later.
        // Any other read error marks this file and goes on.
        const data = await readObject(file.object_id).catch((error) => {
          if (error instanceof Refusal) return "away" as const
          emitErrorLog(error, { "cloud.node_id": file.id })
          return null
        })
        if (data === "away") return false
        found = data
          ? await extractIsolated(kind, data)
          : { state: "failed", text: "" }
      }
      // Only for the bytes it read, and only while the file is not in the
      // trash: a delete meanwhile already took it out of the index.
      // A failure counts and sets when to try again; new bytes start at 0.
      // A row from before the count (attempts 0, no retry_at) is due now.
      // After the last delay the count passes the cap, so no retry_at.
      const failed = found.state === "failed" || found.state === "timeout"
      const attempts = failed ? file.attempts + 1 : 0
      const delay = failed ? (RETRY_MINUTES[attempts - 1] ?? null) : null
      await tx.execute(sql`
        insert into ${texts} (node_id, sha256, state, body, attempts, retry_at)
        select ${file.id}, ${file.sha256}, ${found.state}, ${found.text},
          ${attempts}::int,
          case when ${delay}::int is null then null
            else now() + ${delay}::int * interval '1 minute' end
        where exists (
          select 1 from ${nodes}
          where id = ${file.id} and sha256 = ${file.sha256} and trashed_at is null)
        on conflict (node_id) do update set
          sha256 = excluded.sha256, state = excluded.state,
          body = excluded.body, attempts = excluded.attempts,
          retry_at = excluded.retry_at, indexed_at = now()`)
      return true
    }
    return false
  })
}

// Route handlers (an upload's receipt) and instrumentation (which starts
// the indexer) may be bundled apart, each with its own copy of this module,
// so the state hangs on globalThis: a wake from either reaches the one loop.
type IndexerState = { started: boolean; running: boolean; again: boolean }
const indexer = ((
  globalThis as { cloudTextIndexer?: IndexerState }
).cloudTextIndexer ??= { started: false, running: false, again: false })

/** Reads every file that waits, one at a time. Called again while it runs,
 * it goes round once more when done. */
export async function indexTexts() {
  if (!filesConfigured()) return
  if (indexer.running) {
    indexer.again = true
    return
  }
  indexer.running = true
  try {
    do {
      indexer.again = false
      while (await indexOne()) {}
    } while (indexer.again)
  } finally {
    indexer.running = false
  }
}

/** A failed query's message carries its parameters, here a file's text:
 * only the database's error code goes to the log. */
function logQuietly(error: unknown) {
  const code = (error as { cause?: { code?: unknown } })?.cause?.code
  emitErrorLog(new Error("Cloud text indexing failed"), {
    "db.code": typeof code === "string" ? code : "",
  })
}

/** After an upload or a restore: read the new file soon, not in the
 * member's request. */
export function wakeTextIndexer() {
  // Only the server runs the indexer; a test or a script calls indexTexts.
  if (!indexer.started) return
  setTimeout(
    () => void indexTexts().catch((error) => logQuietly(error)),
    0
  ).unref()
}

export function startTextIndexer() {
  indexer.started = true
  setInterval(wakeTextIndexer, TICK_MS).unref()
  wakeTextIndexer()
}
