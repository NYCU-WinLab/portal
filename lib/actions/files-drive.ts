import { createHash, randomInt } from "node:crypto"

import {
  and,
  count,
  desc,
  eq,
  gt,
  inArray,
  isNull,
  lt,
  or,
  sql,
} from "drizzle-orm"
import { z, ZodError } from "zod"

import { announceChange } from "@/lib/actions/changes"
import {
  type Actor,
  defineAction,
  Refusal,
  runAction,
} from "@/lib/actions/define"
import { recordFileEvent } from "@/lib/actions/files-events"
import { listProjects } from "@/lib/actions/files-projects"
import {
  access,
  beginUpload,
  createFolder,
  deleteFile,
  dropUpload,
  inFolder,
  listSharedFiles,
  maxMemberBytes,
  moveTo,
  type Node,
  ownSpace,
  requireCloud,
  type Role,
} from "@/lib/actions/files"
import { isLabMember } from "@/lib/auth/member"
import { db } from "@/lib/db"
import {
  cloudDrivePasswords as passwords,
  cloudEvents,
  cloudNodes as nodes,
  cloudUploads as uploads,
  user,
} from "@/lib/db/schema"
import { checkedName } from "@/lib/file-names"
import { RateLimited } from "@/lib/refusal"

// The cloud as a network drive (issue 720). The file service speaks WebDAV
// to Finder, Explorer and the Files app, and asks here, one question per
// request, what the member behind a drive password may see and do. Every
// answer comes from the same rules as /cloud: the actions in files.ts.
//
// The drive shows three folders: 我的檔案, the member's own files, 共用,
// what others shared with them, and 專案, their project folders (archived
// ones read only). A path is the names below the drive's root.

export const MINE = "我的檔案"
export const SHARED = "共用"
export const PROJECTS = "專案"

/** 100 random bits in letters and digits that cannot be misread. */
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
const LENGTH = 20
const MAX_PER_MEMBER = 10
/** Files one member may open through the drive in an hour. Copying a
 * folder opens every file in it, so this is far above the web's limit. */
export const DRIVE_READS_PER_HOUR = 2000
/** A file opened again within this time is not logged again. */
const READ_LOG_MINUTES = 60
/** last_used_at is written at most this often. */
const TOUCH_MINUTES = 5

const normal = (password: string) =>
  password.replace(/[\s-]/g, "").toUpperCase()
const hash = (password: string) =>
  createHash("sha256")
    .update(`cloud-drive:${normal(password)}`)
    .digest("hex")

/** The user name the drive asks for: the account name, else the email. */
async function signInName(userId: string) {
  const [row] = await db
    .select({ username: user.username, email: user.email })
    .from(user)
    .where(eq(user.id, userId))
  return row?.username || row?.email || ""
}

export const listDrivePasswords = defineAction({
  name: "list_drive_passwords",
  title: "網路磁碟密碼",
  description:
    "The signed-in member's passwords for mounting the lab's own cloud as a network drive (Finder, Windows Explorer, the Files app): id, device name, when each was made and last used. Never the password itself. Also the address and the user name to sign in with.",
  kind: "query",
  input: z.object({}),
  run: async (actor) => {
    requireCloud(actor)
    const rows = await db
      .select({
        id: passwords.id,
        name: passwords.name,
        createdAt: passwords.createdAt,
        lastUsedAt: passwords.lastUsedAt,
      })
      .from(passwords)
      .where(
        and(eq(passwords.userId, actor.userId), isNull(passwords.revokedAt))
      )
      .orderBy(desc(passwords.createdAt))
    return {
      address: driveAddress(),
      user: await signInName(actor.userId),
      passwords: rows,
    }
  },
})

export const driveAddress = () =>
  (process.env.FILES_URL ?? "").replace(/\/+$/, "")

export const createDrivePassword = defineAction({
  name: "create_drive_password",
  title: "建立網路磁碟密碼",
  description:
    "Makes a password for one device to mount the lab's own cloud as a network drive, and returns it once; only its hash is kept.",
  kind: "mutation",
  mcpExcludedBecause:
    "the password opens the member's files and is shown once; a member makes it on /cloud/drive so it never passes through an agent's context",
  input: z.object({
    name: z.string().trim().min(1, "請填裝置名稱").max(60, "名稱最多 60 字"),
  }),
  run: async (actor, { name }) => {
    requireCloud(actor)
    const raw = Array.from(
      { length: LENGTH },
      () => ALPHABET[randomInt(ALPHABET.length)]
    ).join("")
    const password = raw.match(/.{4}/g)!.join("-")
    return db.transaction(async (tx) => {
      // Serialises a member's creations so the cap holds.
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext('drive_passwords'), hashtext(${actor.userId}))`
      )
      const [{ active }] = await tx
        .select({ active: count() })
        .from(passwords)
        .where(
          and(eq(passwords.userId, actor.userId), isNull(passwords.revokedAt))
        )
      if (active >= MAX_PER_MEMBER)
        throw new Refusal(`最多 ${MAX_PER_MEMBER} 個，先撤銷不用的`)
      const [created] = await tx
        .insert(passwords)
        .values({ userId: actor.userId, name, tokenHash: hash(password) })
        .returning({ id: passwords.id, name: passwords.name })
      return {
        ...created,
        password,
        address: driveAddress(),
        user: await signInName(actor.userId),
      }
    })
  },
})

export const revokeDrivePassword = defineAction({
  name: "revoke_drive_password",
  title: "撤銷網路磁碟密碼",
  description:
    "Revokes one of the member's network drive passwords by id: the device it was on can no longer open the cloud.",
  kind: "mutation",
  idempotent: true,
  input: z.object({ id: z.uuid() }),
  run: async (actor, { id }) => {
    const [revoked] = await db
      .update(passwords)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(passwords.id, id),
          eq(passwords.userId, actor.userId),
          isNull(passwords.revokedAt)
        )
      )
      .returning({ id: passwords.id, name: passwords.name })
    if (!revoked) throw new Refusal("找不到這個密碼")
    return revoked
  },
})

/** The member a drive password belongs to, when the user name is theirs
 * and they are still in the lab; null otherwise, with no reason given. */
export async function checkDrivePassword(name: string, password: string) {
  if (normal(password).length !== LENGTH) return null
  const [row] = await db
    .select({
      id: passwords.id,
      userId: passwords.userId,
      lastUsedAt: passwords.lastUsedAt,
      username: user.username,
      email: user.email,
    })
    .from(passwords)
    .innerJoin(user, eq(user.id, passwords.userId))
    .where(
      and(eq(passwords.tokenHash, hash(password)), isNull(passwords.revokedAt))
    )
  const given = name.trim().toLowerCase()
  if (
    !row ||
    !given ||
    (given !== row.username?.toLowerCase() && given !== row.email.toLowerCase())
  )
    return null
  if (!(await isLabMember(row.userId))) return null
  const stale = new Date(Date.now() - TOUCH_MINUTES * 60_000)
  if (!row.lastUsedAt || row.lastUsedAt < stale)
    await db
      .update(passwords)
      .set({ lastUsedAt: new Date() })
      .where(
        and(
          eq(passwords.id, row.id),
          or(isNull(passwords.lastUsedAt), lt(passwords.lastUsedAt, stale))
        )
      )
  const actor: Actor = {
    userId: row.userId,
    via: "api",
    tokenId: row.id,
    client: "network drive",
  }
  return actor
}

/** What the file service is told of an entry. */
export type DriveEntry = {
  name: string
  kind: "folder" | "file"
  size: number
  modified: string
  created: string
  etag: string
}

/** The drive's own folders are as old as the drive. */
const FIXED = new Date("2026-12-21T00:00:00Z")
const virtual = (name: string): DriveEntry => ({
  name,
  kind: "folder",
  size: 0,
  modified: FIXED.toISOString(),
  created: FIXED.toISOString(),
  etag: `drive-${name}`,
})
const entryOf = (node: Node): DriveEntry => ({
  name: node.name,
  kind: node.kind as "folder" | "file",
  size: node.size,
  modified: node.updatedAt.toISOString(),
  created: node.createdAt.toISOString(),
  etag: node.objectId ?? `${node.id}-${node.updatedAt.getTime()}`,
})

/** A failure the drive answers with this HTTP status. */
export class DriveError extends Error {
  constructor(
    readonly status: number,
    message = ""
  ) {
    super(message)
  }
}

/** The member's project folders, open and archived, under names unique on
 * the drive like sharedEntries. */
async function projectEntries(actor: Actor) {
  const [open, archived] = await Promise.all([
    runAction(listProjects, actor, {}),
    runAction(listProjects, actor, { archived: true }),
  ])
  return unique(
    [...open.projects, ...archived.projects].map((p) => ({
      id: p.folder_id,
      name: p.name,
      kind: "folder" as const,
      owner: p.archived ? "已封存" : "",
    }))
  )
}

/** What others shared with the member, under names unique on the drive:
 * a second entry of the same name gets its owner's name after it. */
async function sharedEntries(actor: Actor) {
  const { entries } = await runAction(listSharedFiles, actor, {})
  return unique(entries)
}

function unique<
  T extends { name: string; kind: "folder" | "file"; owner: string },
>(entries: T[]) {
  const taken = new Set<string>()
  return entries.map((entry) => {
    let name = entry.name
    if (taken.has(name.toLowerCase())) {
      const dot = name.lastIndexOf(".")
      name =
        dot > 0 && entry.kind === "file"
          ? `${name.slice(0, dot)} (${entry.owner})${name.slice(dot)}`
          : `${name} (${entry.owner})`
    }
    taken.add(name.toLowerCase())
    return { ...entry, name }
  })
}

type Place =
  | { at: "root" }
  | { at: "mine" }
  | { at: "shared" }
  | { at: "projects" }
  | { at: "node"; node: Node; role: Role }

/** The child of a folder by name, whatever its case, not in the trash. */
async function child(spaceId: string, parentId: string | null, name: string) {
  const [row] = await db
    .select()
    .from(nodes)
    .where(
      and(
        inFolder(spaceId, parentId),
        sql`lower(${nodes.name}) = lower(${name})`
      )
    )
  return row ?? null
}

/** Where a path leads, or null when nothing the member may see is there. */
export async function resolve(
  actor: Actor,
  path: string[]
): Promise<Place | null> {
  if (!path.length) return { at: "root" }
  const [top, ...rest] = path
  let node: Node | null = null
  if (top === MINE) {
    if (!rest.length) return { at: "mine" }
    const spaceId = await ownSpace(actor)
    if (!spaceId) return null
    for (const name of rest) {
      if (node && node.kind !== "folder") return null
      node = await child(spaceId, node?.id ?? null, name)
      if (!node) return null
    }
    // Walked down from the member's own top, past nothing in the trash.
    return { at: "node", node: node!, role: "owner" }
  } else if (top === SHARED || top === PROJECTS) {
    if (!rest.length) return { at: top === SHARED ? "shared" : "projects" }
    const given = (
      top === SHARED ? await sharedEntries(actor) : await projectEntries(actor)
    ).find((e) => e.name.toLowerCase() === rest[0].toLowerCase())
    if (!given) return null
    for (const name of rest.slice(1)) {
      const parent: Node | null =
        node ?? (await db.select().from(nodes).where(eq(nodes.id, given.id)))[0]
      if (!parent || parent.kind !== "folder") return null
      node = await child(parent.spaceId, parent.id, name)
      if (!node) return null
    }
    node ??= (await db.select().from(nodes).where(eq(nodes.id, given.id)))[0]
    if (!node) return null
  } else return null
  try {
    const { role } = await access(actor, node!.id, "viewer")
    return { at: "node", node: node!, role }
  } catch (error) {
    if (error instanceof Refusal) return null
    throw error
  }
}

const parentOf = (path: string[]) => path.slice(0, -1)

/** The folder to put a new entry in: its id, null for the member's own top. */
async function folderFor(actor: Actor, path: string[]) {
  if (path.length < 2) throw new DriveError(403)
  const parent = await resolve(actor, parentOf(path))
  if (!parent) throw new DriveError(409)
  if (parent.at === "mine") return null
  if (parent.at !== "node" || parent.node.kind !== "folder")
    throw new DriveError(parent.at === "node" ? 409 : 403)
  if (parent.role === "viewer") throw new DriveError(403)
  return parent.node.id
}

function nameOf(path: string[]) {
  const checked = checkedName(path.at(-1) ?? "")
  if ("error" in checked) throw new DriveError(400, checked.error)
  return checked.name
}

const where = async (actor: Actor, path: string[]) => {
  const place = await resolve(actor, path)
  if (!place) throw new DriveError(404)
  return place
}

const nodeAt = async (actor: Actor, path: string[]) => {
  const place = await where(actor, path)
  if (place.at !== "node") throw new DriveError(403)
  return place.node
}

/** How much more the member may store: their own limit, then the cloud's. */
async function quota(actor: Actor) {
  const spaceId = await ownSpace(actor)
  if (!spaceId) return { used: 0, available: maxMemberBytes() }
  const [{ used }] = (
    await db.execute<{ used: string }>(sql`
      select (select coalesce(sum(size), 0) from ${nodes} where space_id = ${spaceId})
           + (select coalesce(sum(size), 0) from ${uploads} where space_id = ${spaceId}) as used`)
  ).rows
  return {
    used: Number(used),
    available: Math.max(0, maxMemberBytes() - Number(used)),
  }
}

/** Opens a file: logged once an hour per file, and limited per hour. */
async function read(actor: Actor, path: string[]) {
  const node = await nodeAt(actor, path)
  if (node.kind !== "file") throw new DriveError(405)
  const since = new Date(Date.now() - READ_LOG_MINUTES * 60_000)
  const [seen] = await db
    .select({ id: cloudEvents.id })
    .from(cloudEvents)
    .where(
      and(
        eq(cloudEvents.actorId, actor.userId),
        eq(cloudEvents.kind, "download"),
        eq(cloudEvents.nodeId, node.id),
        gt(cloudEvents.at, since)
      )
    )
    .limit(1)
  if (!seen) {
    const [{ opened }] = await db
      .select({
        opened: sql<number>`count(distinct ${cloudEvents.nodeId})::int`,
      })
      .from(cloudEvents)
      .where(
        and(
          eq(cloudEvents.actorId, actor.userId),
          eq(cloudEvents.kind, "download"),
          gt(cloudEvents.at, new Date(Date.now() - 3600_000))
        )
      )
    if (opened >= DRIVE_READS_PER_HOUR)
      throw new RateLimited("開啟太多檔案，請稍後再試", 600)
    await recordFileEvent(db, {
      kind: "download",
      actorId: actor.userId,
      nodeId: node.id,
      nodeName: node.name,
      spaceId: node.spaceId,
      detail: "drive",
    })
  }
  return { object_id: node.objectId!, size: node.size }
}

export const driveOp = z.discriminatedUnion("op", [
  z.object({ op: z.literal("whoami") }),
  z.object({ op: z.literal("stat"), path: z.array(z.string()) }),
  z.object({ op: z.literal("list"), path: z.array(z.string()) }),
  z.object({ op: z.literal("quota") }),
  z.object({ op: z.literal("read"), path: z.array(z.string()) }),
  z.object({
    op: z.literal("begin"),
    path: z.array(z.string()),
    size: z.int().min(0),
  }),
  z.object({ op: z.literal("cancel"), id: z.string().regex(/^[0-9a-f]{32}$/) }),
  z.object({ op: z.literal("mkcol"), path: z.array(z.string()) }),
  z.object({ op: z.literal("remove"), path: z.array(z.string()) }),
  z.object({
    op: z.literal("move"),
    path: z.array(z.string()),
    to: z.array(z.string()),
    overwrite: z.boolean(),
  }),
])
export type DriveOp = z.infer<typeof driveOp>

/** The HTTP status for a refusal from the cloud's actions. */
export function statusOf(error: unknown): number | null {
  if (error instanceof DriveError) return error.status
  if (error instanceof ZodError) return 400
  if (error instanceof RateLimited) return 429
  if (!(error instanceof Refusal)) return null
  const text = error.message
  if (/找不到/.test(text)) return 404
  if (/空間不夠|空間滿了/.test(text)) return 507
  if (/檔案超過/.test(text)) return 413
  if (/同名/.test(text)) return 405
  if (/暫時連不上/.test(text)) return 503
  return 403
}

/** One question from the file service, as the member it signed in. */
export async function runDrive(actor: Actor, input: DriveOp): Promise<unknown> {
  requireCloud(actor)
  switch (input.op) {
    case "whoami":
      return { ok: true }
    case "stat": {
      const place = await resolve(actor, input.path)
      if (!place) return { entry: null }
      if (place.at === "node") return { entry: entryOf(place.node) }
      return { entry: virtual(input.path.at(-1) ?? "") }
    }
    case "list": {
      const place = await where(actor, input.path)
      if (place.at === "root")
        return {
          entries: [virtual(MINE), virtual(SHARED), virtual(PROJECTS)],
        }
      if (place.at === "shared" || place.at === "projects") {
        const shared =
          place.at === "shared"
            ? await sharedEntries(actor)
            : await projectEntries(actor)
        const rows = shared.length
          ? await db
              .select()
              .from(nodes)
              .where(
                inArray(
                  nodes.id,
                  shared.map((e) => e.id)
                )
              )
          : []
        const byId = new Map(rows.map((r) => [r.id, r]))
        return {
          entries: shared.flatMap((e) => {
            const node = byId.get(e.id)
            return node ? [{ ...entryOf(node), name: e.name }] : []
          }),
        }
      }
      if (place.at === "node" && place.node.kind !== "folder")
        throw new DriveError(405)
      const spaceId =
        place.at === "node" ? place.node.spaceId : await ownSpace(actor)
      const folderId = place.at === "node" ? place.node.id : null
      const rows = spaceId
        ? await db
            .select()
            .from(nodes)
            .where(inFolder(spaceId, folderId))
            .orderBy(sql`${nodes.kind} = 'file'`, nodes.name)
        : []
      return { entries: rows.map(entryOf) }
    }
    case "quota":
      return await quota(actor)
    case "read":
      return await read(actor, input.path)
    case "begin": {
      const name = nameOf(input.path)
      const folderId = await folderFor(actor, input.path)
      const there = await resolve(actor, input.path)
      if (there?.at === "node" && there.node.kind === "folder")
        throw new DriveError(405)
      const id = await beginUpload(actor, {
        folder_id: folderId,
        name,
        size: input.size,
        replace: true,
      })
      return { id, existed: there?.at === "node" }
    }
    case "cancel": {
      const [row] = await db
        .select({ id: uploads.id })
        .from(uploads)
        .where(and(eq(uploads.id, input.id), eq(uploads.userId, actor.userId)))
      if (row) await dropUpload(row.id)
      return { ok: true }
    }
    case "mkcol": {
      const name = nameOf(input.path)
      if (await resolve(actor, input.path)) throw new DriveError(405)
      const folderId = await folderFor(actor, input.path)
      await runAction(createFolder, actor, { folder_id: folderId, name })
      return { ok: true }
    }
    case "remove": {
      const node = await nodeAt(actor, input.path)
      await runAction(deleteFile, actor, { id: node.id })
      return { ok: true }
    }
    case "move": {
      const node = await nodeAt(actor, input.path)
      const name = nameOf(input.to)
      const folderId = await folderFor(actor, input.to)
      const there = await resolve(actor, input.to)
      let created = true
      let replaceId: string | undefined
      if (there && !(there.at === "node" && there.node.id === node.id)) {
        if (!input.overwrite) throw new DriveError(412)
        if (there.at !== "node") throw new DriveError(403)
        replaceId = there.node.id
        created = false
      } else if (there) created = false
      await moveTo(actor, node.id, folderId, name, replaceId)
      await announceChange("move_file").catch(() => {})
      return { created }
    }
  }
}
