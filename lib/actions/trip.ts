import { Refusal } from "./define"
import { and, asc, count, desc, eq, inArray, sql, sum } from "drizzle-orm"
import { zipSync } from "fflate"
import { z } from "zod"

import { isAdmin } from "@/lib/actions/authz"
import { type Actor, defineAction } from "@/lib/actions/define"
import { queueMail } from "@/lib/actions/mail"
import { ACCOUNTING, reminderMessage } from "@/lib/actions/receipts"
import { db } from "@/lib/db"
import { account, signatures, tripFiles, trips, user } from "@/lib/db/schema"
import {
  findKeycloakUser,
  getKeycloakUserGroupPaths,
  labDirectory,
  labStatusOf,
  realmAccounts,
} from "@/lib/keycloak"
import { mailBody } from "@/lib/mail-body"
import { emitErrorLog } from "@/lib/otel"
import { processUpload } from "@/lib/pdf-sign"

const id = z.uuid("id 格式不對")

/** Largest file accepted, in bytes. */
export const TRIP_FILE_LIMIT = 10 * 1024 * 1024
// No PNG: decoding one takes width x height x 4 bytes whatever its file
// size, and its header can lie. The page turns photos into JPEG first, and
// a JPEG is embedded as it is, never decoded.
const uploadTypes = ["application/pdf", "image/jpeg"] as const

const description = z
  .string()
  .trim()
  .max(200, "說明最多 200 字")
  .nullish()
  .transform((text) => text || null)

/** Each member's Keycloak id, by portal user id. */
async function keycloakIds(userIds: string[]) {
  if (userIds.length === 0) return new Map<string, string>()
  const rows = await db
    .select({ userId: account.userId, sub: account.accountId })
    .from(account)
    .where(
      and(eq(account.providerId, "keycloak"), inArray(account.userId, userIds))
    )
  return new Map(rows.map((row) => [row.userId, row.sub]))
}

/**
 * The members a reminder may reach: an enabled Keycloak account that is
 * not alumni. From Keycloak's 10 minute caches, for showing the button;
 * nobody when Keycloak cannot answer, so no button shows.
 */
async function remindableMembers(userIds: string[]) {
  if (userIds.length === 0) return new Set<string>()
  try {
    const [subs, accounts, directory] = await Promise.all([
      keycloakIds(userIds),
      realmAccounts(),
      labDirectory(),
    ])
    const enabled = new Set(accounts.map((entry) => entry.id))
    return new Set(
      userIds.filter((userId) => {
        const sub = subs.get(userId)
        return (
          !!sub && enabled.has(sub) && directory.get(sub)?.status !== "alumni"
        )
      })
    )
  } catch (error) {
    emitErrorLog(error, { "trip.remindable": "keycloak unavailable" })
    return new Set<string>()
  }
}

/** The same rule read live, for deciding to send. Throws when Keycloak
 * cannot answer, so nothing is sent on a guess. */
async function stillInLab(userId: string) {
  const sub = (await keycloakIds([userId])).get(userId)
  if (!sub) return false
  const live = await findKeycloakUser(sub)
  if (live?.enabled !== true) return false
  const paths = await getKeycloakUserGroupPaths(sub)
  if (paths.some((path) => path === "/system" || path.startsWith("/system/")))
    return false
  // The same status labDirectory gives: alumni wins over a current group.
  const status = labStatusOf(
    paths.flatMap((path) => /^\/lab-member\/([a-z]+)$/.exec(path)?.[1] ?? [])
  )
  return status !== "alumni"
}

async function findTrip(tripId: string) {
  const [trip] = await db.select().from(trips).where(eq(trips.id, tripId))
  if (!trip) throw new Refusal("找不到這趟出差")
  return trip
}

/** The file's row without its bytes, and whether the actor may touch it. */
async function findFile(actor: Actor, fileId: string) {
  const [file] = await db
    .select({
      id: tripFiles.id,
      tripId: tripFiles.tripId,
      userId: tripFiles.userId,
      filename: tripFiles.filename,
      status: trips.status,
    })
    .from(tripFiles)
    .innerJoin(trips, eq(trips.id, tripFiles.tripId))
    .where(eq(tripFiles.id, fileId))
  const admin = await isAdmin(actor, "trip")
  // Someone else's file is not found, rather than forbidden, so ids leak
  // nothing.
  if (!file || (file.userId !== actor.userId && !admin))
    throw new Refusal("找不到這個檔案")
  return { file, admin, mine: file.userId === actor.userId }
}

/** "東京 收據.pdf" from whatever the member's file was called. */
function pdfName(name: string) {
  const base = name
    .replace(/\.[^.]+$/, "")
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_")
    .trim()
  return `${(base || "file").slice(0, 120)}.pdf`
}

/** The upload as a PDF with its uploader's handwritten signature stamped
 * on page 1, if they saved one and chose to. */
async function processFor(
  userId: string,
  file: Uint8Array,
  contentType: "application/pdf" | "image/jpeg"
) {
  const [signature] = await db
    .select()
    .from(signatures)
    .where(eq(signatures.userId, userId))
  return processUpload({
    file,
    contentType,
    maxBytes: TRIP_FILE_LIMIT,
    signature:
      signature?.image && signature.contentType && signature.stamp
        ? {
            image: signature.image,
            contentType: signature.contentType,
            corner: signature.corner,
          }
        : null,
  })
}

export const listTrips = defineAction({
  name: "list_trips",
  title: "出差",
  description:
    "Business trips, open ones first then newest: id, name, description, status (open takes uploads, closed does not), how many files the signed-in member uploaded, and for trip admins how many people and files in all. Every member sees every trip; files are their own unless they are a trip admin.",
  kind: "query",
  input: z.object({}),
  run: async (actor) => {
    const admin = await isAdmin(actor, "trip")
    const rows = await db
      .select({
        id: trips.id,
        name: trips.name,
        description: trips.description,
        status: trips.status,
        createdAt: trips.createdAt,
        closedAt: trips.closedAt,
        mine: sql<number>`count(${tripFiles.id}) filter (where ${tripFiles.userId} = ${actor.userId})`.mapWith(
          Number
        ),
        files: count(tripFiles.id),
        people: sql<number>`count(distinct ${tripFiles.userId})`.mapWith(
          Number
        ),
      })
      .from(trips)
      .leftJoin(tripFiles, eq(tripFiles.tripId, trips.id))
      .groupBy(trips.id)
      .orderBy(desc(sql`${trips.status} = 'open'`), desc(trips.createdAt))
    return {
      admin,
      trips: rows.map(({ files, people, ...row }) =>
        admin ? { ...row, files, people } : row
      ),
    }
  },
})

export const getTrip = defineAction({
  name: "get_trip",
  title: "出差內容",
  description:
    "One trip with its files (id, filename, description, size in bytes, stamped when their handwritten signature was drawn on page 1, uploaded at): the signed-in member's own, or for a trip admin everyone's grouped by member, each with remindable (whether remind_trip_member may mail them: still in the lab with an enabled account). Use get_trip_file for a file's contents.",
  kind: "query",
  input: z.object({ tripId: id }),
  run: async (actor, { tripId }) => {
    const trip = await findTrip(tripId)
    const admin = await isAdmin(actor, "trip")
    const files = await db
      .select({
        id: tripFiles.id,
        userId: tripFiles.userId,
        member: user.name,
        filename: tripFiles.filename,
        description: tripFiles.description,
        size: tripFiles.size,
        stamped: tripFiles.stamped,
        createdAt: tripFiles.createdAt,
      })
      .from(tripFiles)
      .leftJoin(user, eq(user.id, tripFiles.userId))
      .where(
        and(
          eq(tripFiles.tripId, tripId),
          admin ? undefined : eq(tripFiles.userId, actor.userId)
        )
      )
      .orderBy(asc(user.name), desc(tripFiles.createdAt))
    const people = new Map<
      string,
      {
        userId: string | null
        name: string
        /** Whether a reminder may reach them: in the lab, account enabled. */
        remindable: boolean
        files: typeof files
      }
    >()
    for (const file of files) {
      const key = file.userId ?? "left"
      const person = people.get(key) ?? {
        userId: file.userId,
        name: file.member ?? "已離開的成員",
        remindable: false,
        files: [],
      }
      person.files.push(file)
      people.set(key, person)
    }
    const ids = [...people.values()].flatMap((p) => p.userId ?? [])
    const remindable = admin ? await remindableMembers(ids) : new Set<string>()
    for (const person of people.values())
      person.remindable = !!person.userId && remindable.has(person.userId)
    return {
      trip,
      admin,
      mine: files.filter((file) => file.userId === actor.userId),
      people: admin ? [...people.values()] : [],
    }
  },
  card: {
    kind: "trip",
    path: "/trip/:id",
    input: (tripId) => ({ tripId }),
    render: ({ trip }) => ({
      title: trip.name,
      detail: trip.status === "open" ? "開放上傳" : "已關閉",
    }),
  },
})

export const getTripFile = defineAction({
  name: "get_trip_file",
  title: "下載檔案",
  description:
    "One trip file's PDF as base64 with its filename: the member's own, or anyone's for a trip admin.",
  kind: "query",
  input: z.object({ fileId: id }),
  run: async (actor, { fileId }) => {
    const { file } = await findFile(actor, fileId)
    const [row] = await db
      .select({ data: tripFiles.data })
      .from(tripFiles)
      .where(eq(tripFiles.id, file.id))
    return {
      filename: file.filename,
      contentType: "application/pdf",
      base64: row.data.toString("base64"),
    }
  },
})

export const exportTripFiles = defineAction({
  name: "export_trip_files",
  admin: "trip",
  title: "打包下載",
  description:
    "A zip of a trip's files as base64, one folder per member (trip admins only); userId limits it to one member's files.",
  kind: "query",
  input: z.object({ tripId: id, userId: id.optional() }),
  run: async (actor, { tripId, userId }) => {
    const trip = await findTrip(tripId)
    const rows = await db
      .select({
        member: user.name,
        filename: tripFiles.filename,
        data: tripFiles.data,
      })
      .from(tripFiles)
      .leftJoin(user, eq(user.id, tripFiles.userId))
      .where(
        and(
          eq(tripFiles.tripId, tripId),
          userId ? eq(tripFiles.userId, userId) : undefined
        )
      )
      .orderBy(asc(tripFiles.createdAt))
    if (rows.length === 0) throw new Refusal("還沒有檔案")
    const entries: Record<string, Uint8Array> = {}
    for (const row of rows) {
      // No separators, and never "." or ".." so no entry leaves its folder.
      const folder = (row.member ?? "已離開的成員")
        .replace(/[\\/:*?"<>|\s]/g, "_")
        .replace(/^\.+$/, "_")
      let name = `${folder}/${row.filename}`
      for (let n = 2; name in entries; n++)
        name = `${folder}/${row.filename.replace(/\.pdf$/, "")} (${n}).pdf`
      entries[name] = new Uint8Array(row.data)
    }
    const zip = zipSync(entries, { level: 0 })
    const label = trip.name.replace(/[\\/:*?"<>|]/g, "_")
    const member = userId && rows[0].member ? `_${rows[0].member}` : ""
    return {
      filename: `${label}${member}.zip`,
      contentType: "application/zip",
      base64: Buffer.from(zip).toString("base64"),
    }
  },
})

export const uploadTripFile = defineAction({
  name: "upload_trip_file",
  title: "上傳檔案",
  description: `Uploads one receipt to an open trip as the signed-in member: a PDF or JPEG as base64 (a JPEG becomes a one-page PDF; convert PNGs to JPEG first). Their saved handwritten signature is drawn on page 1 if they chose so. Up to ${TRIP_FILE_LIMIT / 1024 / 1024} MB, with an optional description such as "3/14 飯店住宿".`,
  kind: "mutation",
  additive: true,
  input: z.object({
    tripId: id,
    filename: z.string().trim().min(1, "缺檔名").max(200),
    contentType: z.enum(uploadTypes, "只收 PDF 和 JPG"),
    base64: z.base64("檔案要是 base64"),
    description,
  }),
  run: async (
    actor,
    { tripId, filename, contentType, base64, description }
  ) => {
    const trip = await findTrip(tripId)
    if (trip.status !== "open") throw new Refusal("這趟出差已經關了")
    const raw = Buffer.from(base64, "base64")
    if (raw.length > TRIP_FILE_LIMIT)
      throw new Refusal(
        `檔案最大 ${TRIP_FILE_LIMIT / 1024 / 1024} MB，這個 ${(raw.length / 1024 / 1024).toFixed(1)} MB`
      )
    // Converting, checking and stamping the file happen in the PDF worker.
    const processed = await processFor(
      actor.userId,
      new Uint8Array(raw),
      contentType
    )
    const data = Buffer.from(processed.bytes)
    const [created] = await db
      .insert(tripFiles)
      .values({
        tripId,
        userId: actor.userId,
        filename: pdfName(filename),
        description,
        size: data.length,
        data,
        stamped: processed.stamped,
      })
      .returning({
        id: tripFiles.id,
        filename: tripFiles.filename,
        stamped: tripFiles.stamped,
      })
    return created
  },
})

export const updateTripFile = defineAction({
  name: "update_trip_file",
  title: "修改說明",
  description:
    "Changes the description of one of the signed-in member's own files while the trip is open; an empty one clears it.",
  kind: "mutation",
  input: z.object({ fileId: id, description }),
  run: async (actor, { fileId, description }) => {
    const { file, mine } = await findFile(actor, fileId)
    if (!mine) throw new Refusal("只能改自己的檔案")
    if (file.status !== "open") throw new Refusal("這趟出差已經關了")
    await db
      .update(tripFiles)
      .set({ description })
      .where(eq(tripFiles.id, fileId))
    return { fileId }
  },
})

export const deleteTripFile = defineAction({
  name: "delete_trip_file",
  title: "刪除檔案",
  description:
    "Deletes a trip file: the member's own while the trip is open, or anyone's at any time for a trip admin. It cannot be undone.",
  kind: "mutation",
  confirm: true,
  idempotent: true,
  input: z.object({ fileId: id }),
  run: async (actor, { fileId }) => {
    const { file, admin, mine } = await findFile(actor, fileId)
    if (!admin && !(mine && file.status === "open"))
      throw new Refusal("這趟出差已經關了")
    await db.delete(tripFiles).where(eq(tripFiles.id, fileId))
    return { fileId }
  },
})

const tripFields = {
  name: z.string().trim().min(1, "請填名稱").max(100, "名稱最多 100 字"),
  description: z
    .string()
    .trim()
    .max(500, "說明最多 500 字")
    .nullish()
    .transform((text) => text || null),
}

export const createTrip = defineAction({
  name: "create_trip",
  admin: "trip",
  title: "新增出差",
  description:
    "Opens a trip for uploads (trip admins only): a name such as 2026 ICRA 橫濱 and an optional description (dates, subsidy cap, notes).",
  kind: "mutation",
  additive: true,
  input: z.object(tripFields),
  run: async (actor, input) => {
    const [created] = await db
      .insert(trips)
      .values({ ...input, createdBy: actor.userId })
      .returning({ id: trips.id, name: trips.name })
    return created
  },
})

export const updateTrip = defineAction({
  name: "update_trip",
  admin: "trip",
  title: "修改出差",
  description:
    "Renames a trip, changes its description, or closes it (status closed: members can no longer upload, edit or delete) and reopens it (trip admins only). Leave out what stays the same.",
  kind: "mutation",
  input: z.object({
    tripId: id,
    name: tripFields.name.optional(),
    description: tripFields.description.optional(),
    status: z.enum(["open", "closed"]).optional(),
  }),
  run: async (actor, { tripId, status, ...changes }) => {
    const [updated] = await db
      .update(trips)
      .set({
        ...changes,
        ...(status
          ? { status, closedAt: status === "closed" ? new Date() : null }
          : {}),
      })
      .where(eq(trips.id, tripId))
      .returning({ id: trips.id, status: trips.status })
    if (!updated) throw new Refusal("找不到這趟出差")
    return updated
  },
})

export const deleteTrip = defineAction({
  name: "delete_trip",
  admin: "trip",
  title: "刪除出差",
  description:
    "Deletes a trip with every file in it (trip admins only). It cannot be undone; confirm with the member first.",
  kind: "mutation",
  confirm: true,
  idempotent: true,
  input: z.object({ tripId: id }),
  run: async (actor, { tripId }) => {
    const removed = await db
      .delete(trips)
      .where(eq(trips.id, tripId))
      .returning({ id: trips.id })
    if (removed.length === 0) throw new Refusal("找不到這趟出差")
    return { tripId }
  },
})

export const remindTripMember = defineAction({
  name: "remind_trip_member",
  admin: "trip",
  title: "提醒成員",
  description:
    "Emails one member who has uploaded files to a trip, for trip admins only: message is written by the caller, say what may be missing. The mail copies accounting@winlab.tw and replies go to the caller. Refused when the member has no file in that trip, or has left the lab or had their account disabled (people[].remindable in get_trip says which members may be reminded). Sends every time it runs; it keeps no reminder history.",
  kind: "mutation",
  confirm: true,
  input: z.object({ tripId: id, userId: id, message: reminderMessage }),
  run: async (actor, input) => {
    const trip = await findTrip(input.tripId)
    if (!(await stillInLab(input.userId)))
      throw new Refusal("這位成員已離開實驗室或帳號已停用，不能寄提醒")
    return db.transaction(async (tx) => {
      const [[to], [sender], [file]] = await Promise.all([
        tx
          .select({ email: user.email })
          .from(user)
          .where(eq(user.id, input.userId)),
        tx
          .select({ name: user.name, email: user.email })
          .from(user)
          .where(eq(user.id, actor.userId)),
        tx
          .select({ id: tripFiles.id })
          .from(tripFiles)
          .where(
            and(
              eq(tripFiles.tripId, input.tripId),
              eq(tripFiles.userId, input.userId)
            )
          )
          .limit(1),
      ])
      if (!to || !file) throw new Refusal("這位成員沒有上傳過這趟出差的檔案")
      await queueMail(tx, {
        to: [to.email],
        cc: [ACCOUNTING],
        replyTo: sender?.email,
        kind: "trip_reminder",
        subject: `[WinLab 出差] ${trip.name}`,
        ...mailBody({
          title: trip.name,
          paragraphs: [`${sender?.name ?? "管理員"}留言：`, input.message],
          action: {
            label: "查看出差",
            url: `${process.env.BETTER_AUTH_URL ?? "https://portal.winlab.tw"}/trip/${trip.id}`,
          },
        }),
      })
      return { tripId: input.tripId, userId: input.userId }
    })
  },
})

export const getTripStats = defineAction({
  name: "get_trip_stats",
  title: "出差統計",
  description:
    "Per member: how many trips they uploaded to, how many files and how many bytes. A trip admin sees every member; anyone else sees only themselves.",
  kind: "query",
  input: z.object({}),
  run: async (actor) => {
    const admin = await isAdmin(actor, "trip")
    const members = await db
      .select({
        userId: tripFiles.userId,
        name: user.name,
        trips: sql<number>`count(distinct ${tripFiles.tripId})`.mapWith(Number),
        files: count(tripFiles.id),
        bytes: sum(tripFiles.size).mapWith(Number),
      })
      .from(tripFiles)
      .innerJoin(user, eq(user.id, tripFiles.userId))
      .where(admin ? undefined : eq(tripFiles.userId, actor.userId))
      .groupBy(tripFiles.userId, user.name)
      .orderBy(desc(count(tripFiles.id)), asc(user.name))
    return { members }
  },
})
