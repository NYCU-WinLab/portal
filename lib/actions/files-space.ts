import { eq, inArray, sql } from "drizzle-orm"
import { z } from "zod"

import { defineAction } from "@/lib/actions/define"
import { queueMail } from "@/lib/actions/mail"
import { bytes } from "@/lib/bytes"
import { db, type Db } from "@/lib/db"
import {
  admins,
  cloudNodes as nodes,
  cloudSpaces as spaces,
  cloudUploads as uploads,
  cloudWarnings as warnings,
  user,
} from "@/lib/db/schema"
import { mailBody } from "@/lib/mail-body"
import { emitErrorLog } from "@/lib/otel"
import { Refusal } from "@/lib/refusal"

// How much the lab's own cloud holds in all. The NAS is shared, so the whole
// cloud has a limit; near it the portal admins are told once and decide
// whether to ask for more.

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0]

const setting = (name: string, fallback: number) => {
  const value = Number(process.env[name])
  return Number.isFinite(value) && value > 0 ? value : fallback
}
/** The NAS owner gave the cloud 1.5 TiB of the lab's 2 TiB (issue 802). */
const totalBytes = () => setting("FILES_TOTAL_TIB", 1.5) * 1024 ** 4
/** What a project holds until a portal admin gives it more (issue 786). */
export const projectBytes = () => setting("FILES_PROJECT_GB", 50) * 1024 ** 3
const warnShare = () => setting("FILES_WARN_PERCENT", 70) / 100
/** The warning clears this far below its line, so a delete and an upload
 * around the line do not send it again and again. */
const CLEAR_BELOW = 0.05

async function spaceUsed(tx: Tx | Db) {
  const { rows } = await tx.execute<Record<string, string>>(sql`
    select (select coalesce(sum(size), 0) from ${nodes}) as stored,
           (select count(*) from ${nodes} where kind = 'file') as files,
           (select coalesce(sum(size), 0) from ${uploads}) as uploading`)
  return {
    stored: Number(rows[0].stored),
    files: Number(rows[0].files),
    uploading: Number(rows[0].uploading),
  }
}

/** Refuses an upload that does not fit. Uploads are counted one at a time,
 * at their full size, so together they never pass the limit. */
export async function requireSpace(tx: Tx, size: number) {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended('cloud-space', 0))`
  )
  const { stored, uploading } = await spaceUsed(tx)
  if (stored + uploading + size > totalBytes())
    throw new Refusal("雲端空間滿了，請找 Portal 管理員")
}

/** What the whole cloud can still take, in bytes. */
export async function spaceLeft() {
  const { stored, uploading } = await spaceUsed(db)
  return Math.max(0, totalBytes() - stored - uploading)
}

/** After what is stored changed: warns the portal admins once when it
 * passes the line, by mail and in the error log Golem reads, and gets ready
 * to warn again once it is well below. */
export async function checkSpace() {
  const { stored } = await spaceUsed(db)
  const share = stored / totalBytes()
  if (share < warnShare()) {
    if (share < warnShare() - CLEAR_BELOW)
      await db.delete(warnings).where(eq(warnings.key, "space"))
    return
  }
  const warned = await db.transaction(async (tx) => {
    const [first] = await tx
      .insert(warnings)
      .values({ key: "space" })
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
      kind: "cloud_space",
      to: people.map((p) => p.email),
      subject: `[WinLab 雲端] 空間用了 ${Math.round(share * 100)}%`,
      ...mailBody({
        title: `雲端空間用了 ${Math.round(share * 100)}%`,
        rows: [
          ["已使用", bytes(stored)],
          ["上限", bytes(totalBytes())],
        ],
        paragraphs: ["滿了以後就不能再上傳。要不要加大，請管理員決定。"],
        action: {
          label: "查看雲端",
          url: `${process.env.BETTER_AUTH_URL}/cloud`,
        },
      }),
    })
    return true
  })
  if (warned)
    emitErrorLog(new Error("cloud space passed its warning line"), {
      "cloud.stored_bytes": stored,
      "cloud.total_bytes": totalBytes(),
      "cloud.used_percent": Math.round(share * 100),
    })
}

export const getCloudUsage = defineAction({
  name: "get_cloud_usage",
  title: "雲端用量",
  description:
    "How much the lab's own cloud holds, for portal admins: total (the limit), stored (files, trash included), trash, uploading (space held by unfinished uploads), warn_at (where admins are warned), all in bytes, the number of files, what each member owns, largest first, and every project folder: folder_id, name, stored and limit in bytes, archived, owner_id and owner, and its people (id, name) to pick an owner from. update_project sets a project's owner and limit.",
  kind: "query",
  admin: "portal",
  input: z.object({}),
  run: async () => {
    const [used, trash, members, projects] = await Promise.all([
      spaceUsed(db),
      // What is in a deleted folder counts with it.
      db.execute<{ bytes: string }>(sql`
        with recursive down as (
          select id, size from ${nodes} where trashed_at is not null
          union
          select c.id, c.size from ${nodes} c join down on c.parent_id = down.id
        )
        select coalesce(sum(size), 0) as bytes from down`),
      db
        .select({
          user_id: user.id,
          name: user.name,
          bytes: sql<string>`sum(${nodes.size})`,
        })
        .from(nodes)
        .innerJoin(spaces, eq(spaces.id, nodes.spaceId))
        .innerJoin(user, eq(user.id, spaces.userId))
        .groupBy(user.id, user.name)
        .orderBy(sql`sum(${nodes.size}) desc`),
      db.execute<{
        folder_id: string
        name: string
        stored: string
        quota_bytes: string | null
        archived: boolean
        owner_id: string | null
        owner: string | null
        people: { id: string; name: string }[]
      }>(sql`
        select t.id as folder_id, t.name, p.quota_bytes,
          p.archived_at is not null as archived, p.owner_id, o.name as owner,
          (select coalesce(sum(size), 0) from ${nodes} where space_id = p.id)
            + (select coalesce(sum(size), 0) from ${uploads} where space_id = p.id) as stored,
          coalesce((select json_agg(json_build_object('id', u.id, 'name', u.name) order by u.name)
            from ${user} u where u.id = any(p.member_ids)), '[]') as people
        from ${spaces} p
        join ${nodes} t on t.space_id = p.id and t.parent_id is null
        left join ${user} o on o.id = p.owner_id
        where p.group_id is not null
        order by p.archived_at is not null, t.name`),
    ])
    return {
      total: totalBytes(),
      warn_at: totalBytes() * warnShare(),
      ...used,
      trash: Number(trash.rows[0].bytes),
      members: members.map((m) => ({ ...m, bytes: Number(m.bytes) })),
      projects: projects.rows.map(({ quota_bytes, ...p }) => ({
        ...p,
        stored: Number(p.stored),
        limit: quota_bytes === null ? projectBytes() : Number(quota_bytes),
      })),
    }
  },
})
