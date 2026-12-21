import { Refusal } from "./define"
import { and, asc, eq, isNull, or, type SQL, sql } from "drizzle-orm"
import { z } from "zod"

import { isAdmin, requireAdmin } from "@/lib/actions/authz"
import { type Actor, defineAction } from "@/lib/actions/define"
import { readSchedule } from "@/lib/actions/meetings-shared"
import { db } from "@/lib/db"
import { doorPhrases } from "@/lib/db/schema"
import {
  clock,
  panelName,
  reminderText,
  taipeiWeekMinute,
  weekRanges,
} from "@/lib/door-greeting"
import { taipeiToday } from "@/lib/leave-dates"
import { availableVoices, LAB_VOICE } from "@/lib/tts"

// The door's spoken greeting by the time of day: each member's own phrases,
// the lab's defaults that door admins keep, and the voice clips the door
// speaks them with.

const PART_MAX = 40
// Each phrase is a clip the voice job makes for the member's name.
const OWN_MAX = 20
const part = z
  .string()
  .max(200)
  .transform((value) => value.normalize("NFC").trim().replace(/\s+/g, " "))
  .refine((value) => [...value].length <= PART_MAX, `最多 ${PART_MAX} 個字`)
// A plain string in the schema: a transform would make MCP clients see a
// number and turn "06:00" into one before it is sent.
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "時間要像 22:00")
const minutes = (value: string) =>
  Number(value.slice(0, 2)) * 60 + Number(value.slice(3))
const lab = z
  .boolean()
  .default(false)
  .describe(
    "true for one of the lab's default phrases (door admins only), false for your own."
  )
const fields = z.object({
  before: part.describe('Said before the name, e.g. "晚安，"; may be empty.'),
  after: part.describe(
    'Said after the name, e.g. "這麼晚來，很認真喔。"; may be empty.'
  ),
  starts_at: time.describe("HH:MM, Asia/Taipei."),
  ends_at: time.describe(
    "HH:MM, Asia/Taipei; at or before starts_at runs past midnight."
  ),
  days: z
    .array(z.int().min(1).max(7))
    .min(1, "至少選一天")
    .max(7)
    .default([1, 2, 3, 4, 5, 6, 7])
    .describe("Weekdays the range starts on, 1 Monday to 7 Sunday."),
  enabled: z.boolean().default(true),
  first_visit: z
    .boolean()
    .default(false)
    .describe(
      "Say it only on the member's first opening of the day (the day starts at 06:00 Asia/Taipei); first-visit phrases in force win over the others then."
    ),
  voice: z
    .string()
    .max(100)
    .nullable()
    .default(null)
    .describe(
      "The WinLab TTS voice the door says it in, a username from list_door_voices; null (or cctseng) for the lab's, CC's."
    ),
  default: lab,
})

/** A phrase's voice as stored: null for the lab's. A voice must be one
 * tts.winlab.tw lists as shared, unless the phrase already had it (an
 * edit that leaves the voice alone never fails on it). */
async function checkVoice(voice: string | null, previous: string | null) {
  const value = voice?.trim() || null
  if (!value || value === LAB_VOICE || value === previous)
    return value === LAB_VOICE ? null : value
  const available = await availableVoices()
  if (!available) throw new Refusal("語音服務暫時連不上，請稍後再試")
  if (!available.some((v) => v.username === value))
    throw new Refusal("找不到這個聲音")
  return value
}

const mask = (days: number[]) =>
  days.reduce((bits, day) => bits | (1 << (day - 1)), 0)
const dayList = (bits: number) =>
  [1, 2, 3, 4, 5, 6, 7].filter((day) => bits & (1 << (day - 1)))

type Row = typeof doorPhrases.$inferSelect
const shape = (row: Row) => ({
  id: row.id,
  before: row.before,
  after: row.after,
  starts_at: clock(row.startsAt),
  ends_at: clock(row.endsAt),
  days: dayList(row.days),
  enabled: row.enabled,
  first_visit: row.firstVisit,
  voice: row.voice ?? LAB_VOICE,
  default: row.userId === null,
})
export type DoorPhrase = ReturnType<typeof shape>

const inForce = (rows: Row[], minute: number) =>
  rows.filter(
    (row) =>
      row.enabled &&
      weekRanges(row).some(([start, end]) => start <= minute && minute < end)
  )

/** The rows an actor may change: their own, or the defaults for a door
 * admin. */
async function scope(actor: Actor, isDefault: boolean) {
  if (!isDefault) return eq(doorPhrases.userId, actor.userId)
  await requireAdmin(actor, "door")
  return isNull(doorPhrases.userId)
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

/** Saves a phrase. Phrases may share a time: the door picks one of the
 * phrases in force at random. */
async function save(
  tx: Tx,
  values: Omit<typeof doorPhrases.$inferInsert, "id">,
  where?: { id: string; scope: SQL }
) {
  if (!values.before && !values.after) throw new Refusal("名字前後至少填一個")
  if (values.startsAt === values.endsAt)
    throw new Refusal("開始和結束不能是同一個時間")
  if (where) {
    const [row] = await tx
      .update(doorPhrases)
      .set({ ...values, updatedAt: sql`now()` })
      .where(and(eq(doorPhrases.id, where.id), where.scope))
      .returning()
    if (!row) throw new Refusal("找不到這條問候語")
    return row
  }
  if (values.userId) {
    // One member's creates take turns, so two at once cannot both pass the
    // cap.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext('door_phrases'), hashtext(${values.userId}))`
    )
    const [{ count }] = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(doorPhrases)
      .where(eq(doorPhrases.userId, values.userId))
    if (count >= OWN_MAX) throw new Refusal(`每人最多 ${OWN_MAX} 句`)
  }
  const [row] = await tx.insert(doorPhrases).values(values).returning()
  return row
}

const values = (input: z.infer<typeof fields>, userId: string) => ({
  before: input.before,
  after: input.after,
  startsAt: minutes(input.starts_at),
  endsAt: minutes(input.ends_at),
  days: mask(input.days),
  enabled: input.enabled,
  firstVisit: input.first_visit,
  voice: input.voice,
  updatedBy: userId,
})

export const listDoorPhrases = defineAction({
  name: "list_door_phrases",
  title: "門口問候語",
  description:
    'What the door says when you open it, by the time of day: mine is your own phrases, defaults the lab\'s (door admins keep them). Each phrase says before + your name + after (e.g. "晚安，" name "這麼晚來，很認真喔。") from starts_at to ends_at (HH:MM, Asia/Taipei, past midnight when ends_at <= starts_at) on the listed weekdays (1 Monday to 7 Sunday, the day the range starts). At each opening the door picks at random one of your enabled phrases in force, else one of the enabled defaults in force, else says "Hi <name>". first_visit phrases are said only on a member\'s first opening of the day (from 06:00) and win over the others then. now lists the ids the door picks from for you right now; can_edit_defaults tells whether you may change the defaults.',
  kind: "query",
  input: z.object({}),
  run: async (actor) => {
    const [rows, admin] = await Promise.all([
      db
        .select()
        .from(doorPhrases)
        .where(
          or(eq(doorPhrases.userId, actor.userId), isNull(doorPhrases.userId))
        )
        .orderBy(asc(doorPhrases.startsAt), asc(doorPhrases.createdAt)),
      isAdmin(actor, "door"),
    ])
    const mine = rows.filter((row) => row.userId !== null)
    const defaults = rows.filter((row) => row.userId === null)
    const minute = taipeiWeekMinute(new Date())
    const own = inForce(mine, minute)
    const now = (own.length ? own : inForce(defaults, minute)).map(
      (row) => row.id
    )
    return {
      mine: mine.map(shape),
      defaults: defaults.map(shape),
      now,
      can_edit_defaults: admin,
    }
  },
})

export const createDoorPhrase = defineAction({
  name: "create_door_phrase",
  refreshesDoorPanel: true,
  title: "新增門口問候語",
  description:
    "Adds one of your own phrases to what the door says when you open it, or with default true one of the lab's defaults (door admins). The door speaks it in voice (CC's by default) once the voice job has made its clips, and in the lab's or the stock voice until then.",
  kind: "mutation",
  input: fields,
  run: async (actor, input) => {
    await scope(actor, input.default)
    const voice = await checkVoice(input.voice, null)
    const row = await db.transaction((tx) =>
      save(tx, {
        ...values({ ...input, voice }, actor.userId),
        userId: input.default ? null : actor.userId,
        createdBy: actor.userId,
      })
    )
    return shape(row)
  },
})

export const updateDoorPhrase = defineAction({
  name: "update_door_phrase",
  refreshesDoorPanel: true,
  title: "修改門口問候語",
  description:
    "Replaces one of your own phrases, or with default true one of the lab's defaults (door admins); send every field back as list_door_phrases returns it, since a field left out goes back to its default. Set enabled false to pause it without deleting it.",
  kind: "mutation",
  input: fields.extend({ id: z.uuid("找不到這條問候語") }),
  run: async (actor, { id, ...input }) => {
    const where = { id, scope: await scope(actor, input.default) }
    const [stored] = await db
      .select({ voice: doorPhrases.voice })
      .from(doorPhrases)
      .where(and(eq(doorPhrases.id, id), where.scope))
    if (!stored) throw new Refusal("找不到這條問候語")
    const voice = await checkVoice(input.voice, stored.voice)
    const row = await db.transaction((tx) =>
      save(tx, values({ ...input, voice }, actor.userId), where)
    )
    return shape(row)
  },
})

export const deleteDoorPhrase = defineAction({
  name: "delete_door_phrase",
  refreshesDoorPanel: true,
  title: "刪除門口問候語",
  description:
    "Deletes one of your own phrases, or with default true one of the lab's defaults (door admins).",
  kind: "mutation",
  confirm: true,
  idempotent: true,
  input: z.object({ id: z.uuid("找不到這條問候語"), default: lab }),
  run: async (actor, { id, default: isDefault }) => {
    const [row] = await db
      .delete(doorPhrases)
      .where(and(eq(doorPhrases.id, id), await scope(actor, isDefault)))
      .returning({ id: doorPhrases.id })
    if (!row) throw new Refusal("找不到這條問候語")
    return { id }
  },
})

// What the door reads (not actions: the panel is a machine with its own
// secret, /api/door/greetings), and the voice job in lib/actions/door-voice.

export type PanelRule = {
  before: string
  after: string
  start: number
  end: number
  days: number
  first: boolean
  /** The voice the phrase names, as stored; the panel resolves it. */
  voice: string | null
}

/** The enabled rules, as the door evaluates them at open time: the lab's
 * defaults, and each member's own by the member's id. */
export async function panelPhrases() {
  const rows = await db
    .select()
    .from(doorPhrases)
    .where(eq(doorPhrases.enabled, true))
    .orderBy(asc(doorPhrases.startsAt))
  const defaults: PanelRule[] = []
  const members = new Map<string, PanelRule[]>()
  for (const row of rows) {
    const rule = {
      before: row.before,
      after: row.after,
      start: row.startsAt,
      end: row.endsAt,
      days: row.days,
      first: row.firstVisit,
      voice: row.voice,
    }
    if (row.userId === null) defaults.push(rule)
    else members.set(row.userId, [...(members.get(row.userId) ?? []), rule])
  }
  return { defaults, members }
}

/** The reminder the door says before the next lab meeting (not a
 * holiday), or null when none is scheduled. */
export async function meetingReminder() {
  const today = taipeiToday()
  const next = (await readSchedule({ fromDate: today })).find(
    (row) => row.date >= today && row.kind !== "holiday"
  )
  if (!next) return null
  return reminderText(
    next.presenter ? panelName(next.presenter.name) : null,
    next.location ?? ""
  )
}
