import { Refusal } from "./define"
import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lte,
  or,
  sql,
} from "drizzle-orm"
import { alias } from "drizzle-orm/pg-core"
import { z } from "zod"

import { defineAction } from "@/lib/actions/define"
import { cancelLabMeeting, releaseWeek } from "@/lib/actions/meetings-mail"
import { db } from "@/lib/db"
import {
  isoDate,
  optionalText,
  optionalUrl,
  requirePaper,
} from "@/lib/actions/meetings"
import {
  changeSchedule,
  meetingOn,
  presenterRoster,
  QUESTIONERS_PER_WEEK,
} from "@/lib/actions/meetings-shared"
import {
  meetingChanges,
  meetingKinds,
  meetingQuestioners,
  meetings,
  roomBookings,
  semesters,
  user,
} from "@/lib/db/schema"
import { taipeiToday } from "@/lib/leave-dates"
import { addDays, semesterOf } from "@/lib/semester"

const isUniqueViolation = (error: unknown) =>
  (error as { cause?: { code?: string } })?.cause?.code === "23505"

const kind = z.enum(meetingKinds, "類型是 regular、thesis、speaker 或 holiday")
const time = z
  .string()
  .trim()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "時間格式是 HH:MM")

export const generateSemester = defineAction({
  name: "generate_semester",
  admin: "meetings",
  title: "產生學期排程",
  description:
    "Admins only. Sets up a semester: start is its first week of classes, and weeks how many weeks of classes it has; every week's label is counted from them (第 1 週 to 第 <weeks> 週, 寒假 or 暑假 before and after); running it again for the same semester moves that start. Also adds one meeting a week, weeks rows from start, 7 days apart, skipping dates that already have one. Dates listed in holidays become holiday weeks with that reason. Presenters are not assigned; use fill_presenters after.",
  kind: "mutation",
  input: z.object({
    start: isoDate,
    weeks: z.number().int().min(1).max(30),
    holidays: z
      .array(
        z.object({
          date: isoDate,
          reason: z.string().trim().min(1, "請填放假原因").max(50),
        })
      )
      .default([]),
  }),
  run: async (actor, { start, weeks, holidays }) => {
    const dates = Array.from({ length: weeks }, (_, week) =>
      addDays(start, week * 7)
    )
    const off = new Map(holidays.map(({ date, reason }) => [date, reason]))
    for (const date of off.keys())
      if (!dates.includes(date)) throw new Refusal(`${date} 不在這學期的週次裡`)
    const window = semesterOf(start)
    return changeSchedule(actor, "generate_semester", async (tx) => {
      await tx
        .delete(semesters)
        .where(
          and(
            gte(semesters.start, window.start),
            lte(semesters.start, window.end)
          )
        )
      await tx.insert(semesters).values({ start, weeks })
      const added = await tx
        .insert(meetings)
        .values(
          dates.map((date) => ({
            date,
            kind: off.has(date) ? ("holiday" as const) : ("regular" as const),
            holiday: off.get(date) ?? null,
          }))
        )
        .onConflictDoNothing()
        .returning({ date: meetings.date })
      return { added: added.length, skipped: weeks - added.length }
    })
  },
})

export const addLabMeeting = defineAction({
  name: "add_lab_meeting",
  admin: "meetings",
  title: "新增一週",
  description: `Admins only. Adds one meeting on date; its week label comes from the semester (generate_semester). kind is regular (default), thesis, speaker or holiday; holiday says why there is no meeting.`,
  kind: "mutation",
  additive: true,
  input: z.object({
    date: isoDate,
    kind: kind.default("regular"),
    holiday: optionalText(50),
    title: optionalText(300),
  }),
  run: async (actor, { date, kind, holiday, title }) => {
    if (kind === "holiday" && !holiday) throw new Refusal("請填放假原因")
    return changeSchedule(actor, "add_lab_meeting", async (tx) => {
      const [added] = await tx
        .insert(meetings)
        .values({
          date,
          kind,
          holiday: kind === "holiday" ? holiday : null,
          title: kind === "regular" || kind === "holiday" ? null : title,
        })
        .onConflictDoNothing()
        .returning({ date: meetings.date })
      if (!added) throw new Refusal(`${date} 已經有會議`)
      return added
    })
  },
})

export const updateLabMeeting = defineAction({
  name: "update_lab_meeting",
  admin: "meetings",
  title: "編輯會議",
  description:
    "Admins only. Changes any part of one week: moves it to newDate, changes its kind, holiday reason, presenterId (a member id, or null to open the week), paperId (from list_papers, regular weeks only), title (thesis and speaker weeks), slides and recording links, notes, location and startsAt (HH:MM). Leave a field out to keep it.",
  kind: "mutation",
  confirm: true,
  input: z.object({
    date: isoDate,
    newDate: isoDate.optional(),
    kind: kind.optional(),
    holiday: optionalText(50),
    presenterId: z.uuid().nullish(),
    paperId: z.uuid().nullish(),
    title: optionalText(300),
    slidesUrl: optionalUrl,
    recordingUrl: optionalUrl,
    notes: optionalText(1000),
    location: z.string().trim().min(1).max(100).optional(),
    startsAt: time.optional(),
  }),
  run: async (actor, { date, newDate, ...input }) => {
    return changeSchedule(actor, "update_lab_meeting", async (tx) => {
      const meeting = await meetingOn(tx, date)
      const next = { ...meeting }
      for (const [key, value] of Object.entries(input))
        if (value !== undefined) Object.assign(next, { [key]: value })
      if (newDate) next.date = newDate
      // A kind change drops what the new kind cannot have.
      if (next.kind !== "holiday") next.holiday = null
      if (next.kind === "holiday" && !next.holiday)
        throw new Refusal("請填放假原因")
      if (next.kind === "holiday" || next.kind === "speaker")
        next.presenterId = null
      if (next.kind !== "regular") next.paperId = null
      if (next.paperId && next.paperId !== meeting.paperId)
        await requirePaper(tx, next.paperId)
      const { id, ...change } = next
      try {
        await tx.update(meetings).set(change).where(eq(meetings.id, id))
      } catch (error) {
        if (isUniqueViolation(error))
          throw new Refusal(`${next.date} 已經有會議`)
        throw error
      }
      // A Teams meeting already made for the old date, time or place.
      const moved =
        next.date !== meeting.date ||
        next.startsAt.slice(0, 5) !== meeting.startsAt.slice(0, 5) ||
        next.location !== meeting.location ||
        (next.kind === "holiday") !== (meeting.kind === "holiday")
      const held = moved
        ? await releaseWeek(tx, id, [meeting.date, next.date], actor.userId)
        : null
      return { date: next.date, held }
    }).then(async ({ date, held }) => {
      await cancelLabMeeting(held)
      return { date }
    })
  },
})

export const deleteLabMeeting = defineAction({
  name: "delete_lab_meeting",
  admin: "meetings",
  title: "刪除一週",
  description:
    "Admins only. Removes the meeting on date with its questioners. Other weeks do not move.",
  kind: "mutation",
  confirm: true,
  idempotent: true,
  input: z.object({ date: isoDate }),
  run: async (actor, { date }) => {
    return changeSchedule(actor, "delete_lab_meeting", async (tx) => {
      const meeting = await meetingOn(tx, date)
      // Read before the delete unlinks the booking.
      const held = await releaseWeek(tx, meeting.id, [date], actor.userId)
      await tx.delete(meetings).where(eq(meetings.id, meeting.id))
      return held
    }).then(async (held) => {
      await cancelLabMeeting(held)
      return { date }
    })
  },
})

// What moves when two weeks swap: who presents and what they present.
const swapped = [
  "kind",
  "presenterId",
  "paperId",
  "title",
  "slidesUrl",
  "recordingUrl",
  "notes",
] as const

export const swapLabMeetings = defineAction({
  name: "swap_lab_meetings",
  admin: "meetings",
  title: "交換兩週",
  description:
    "Admins only. Swaps who presents, and what, between two weeks of the same semester; dates, place and time stay. Holiday and speaker weeks cannot be swapped.",
  kind: "mutation",
  input: z.object({ first: isoDate, second: isoDate }),
  run: async (actor, { first, second }) => {
    if (first === second) throw new Refusal("請選兩個不同的週")
    if (semesterOf(first).start !== semesterOf(second).start)
      throw new Refusal("只能交換同一學期的兩週")
    return changeSchedule(actor, "swap_lab_meetings", async (tx) => {
      const a = await meetingOn(tx, first)
      const b = await meetingOn(tx, second)
      for (const row of [a, b])
        if (row.kind === "holiday" || row.kind === "speaker")
          throw new Refusal(`${row.date} 是放假或演講週，不能交換`)
      const pick = (row: typeof a) =>
        Object.fromEntries(swapped.map((key) => [key, row[key]]))
      await tx.update(meetings).set(pick(b)).where(eq(meetings.id, a.id))
      await tx.update(meetings).set(pick(a)).where(eq(meetings.id, b.id))
      // A week's Teams booking made early belongs to its new presenter now:
      // they send the invite and hear about its failures. The title follows
      // on the next sync.
      for (const [week, presenterId] of [
        [a, b.presenterId],
        [b, a.presenterId],
      ] as const)
        if (presenterId)
          await tx
            .update(roomBookings)
            .set({ requestedBy: presenterId })
            .where(
              and(
                eq(roomBookings.meetingId, week.id),
                eq(roomBookings.status, "booked")
              )
            )
      return { first, second }
    })
  },
})

export const fillPresenters = defineAction({
  name: "fill_presenters",
  admin: "meetings",
  title: "自動排報告人",
  description:
    "Admins only. Fills every regular week from today on that has no presenter yet with presenters from the presenter list (list_presenters), in turn, starting after the last member already scheduled. Weeks someone already holds are left alone.",
  kind: "mutation",
  input: z.object({}),
  run: async (actor) => {
    return changeSchedule(actor, "fill_presenters", async (tx) => {
      const turn = (await presenterRoster(tx))
        .filter((row) => row.inRotation)
        .map((row) => row.userId)
      if (turn.length === 0) throw new Refusal("報告順序是空的")
      const today = taipeiToday()
      const [last] = await tx
        .select({ presenterId: meetings.presenterId })
        .from(meetings)
        .where(
          and(
            isNotNull(meetings.presenterId),
            eq(meetings.kind, "regular"),
            inArray(meetings.presenterId, turn)
          )
        )
        .orderBy(desc(meetings.date))
        .limit(1)
      const open = await tx
        .select({ id: meetings.id })
        .from(meetings)
        .where(
          and(
            gte(meetings.date, today),
            eq(meetings.kind, "regular"),
            isNull(meetings.presenterId)
          )
        )
        .orderBy(asc(meetings.date))
      let next = last ? turn.indexOf(last.presenterId!) + 1 : 0
      for (const week of open) {
        await tx
          .update(meetings)
          .set({ presenterId: turn[next % turn.length] })
          .where(eq(meetings.id, week.id))
        next += 1
      }
      return { filled: open.length }
    })
  },
})

export const setQuestioners = defineAction({
  name: "set_questioners",
  admin: "meetings",
  title: "指定提問人",
  description: `Admins only. Sets who asks questions on one week, up to ${QUESTIONERS_PER_WEEK} member ids. They become fixed picks the automatic assignment never moves; seats left empty are filled automatically. An empty list hands the whole week back to the automatic assignment.`,
  kind: "mutation",
  input: z.object({
    date: isoDate,
    userIds: z
      .array(z.uuid())
      .max(QUESTIONERS_PER_WEEK, `每週最多 ${QUESTIONERS_PER_WEEK} 位`),
  }),
  run: async (actor, { date, userIds }) => {
    return changeSchedule(actor, "set_questioners", async (tx) => {
      const meeting = await meetingOn(tx, date)
      if (date < taipeiToday()) throw new Refusal(`${date} 已經過了`)
      if (userIds.includes(meeting.presenterId ?? ""))
        throw new Refusal("報告人不能當自己那週的提問人")
      await tx
        .delete(meetingQuestioners)
        .where(eq(meetingQuestioners.meetingId, meeting.id))
      const unique = [...new Set(userIds)]
      if (unique.length)
        await tx.insert(meetingQuestioners).values(
          unique.map((userId) => ({
            meetingId: meeting.id,
            userId,
            manual: true,
          }))
        )
      return { date }
    })
  },
})

const changedMember = alias(user, "changed_member")

export const listMeetingChanges = defineAction({
  name: "list_meeting_changes",
  admin: "meetings",
  title: "會議異動紀錄",
  description:
    "Admins only. Who changed the lab meeting schedule or the presenter list, newest first: when, the member who acted (by; null for a service key, named in service), via (web, mcp or api), agent (stanny when Stanny acted for them), the action, and what changed. target week: date is the week (its new date when moved), member its presenter after the change (before it, when deleted), before and after hold only the fields that changed (presenterId, paperId, kind, date, manual questioners and so on; null when the week was added or deleted). target presenter: member is who was added, removed or moved in the presenter list, before and after hold their position. Narrow with date (one week, also under the date it had before a move) or memberId (their place in the list, and weeks they present or were taken off). Automatic questioner seats are not recorded; manual picks are, including ones dropped when their pick became the presenter.",
  kind: "query",
  input: z.object({
    date: isoDate.optional(),
    memberId: z.uuid().optional(),
    limit: z.number().int().min(1).max(200).default(50),
  }),
  run: async (_actor, { date, memberId, limit }) => {
    const rows = await db
      .select({
        id: meetingChanges.id,
        at: meetingChanges.at,
        by: user.name,
        byId: meetingChanges.userId,
        via: meetingChanges.via,
        service: meetingChanges.service,
        agent: meetingChanges.agent,
        action: meetingChanges.action,
        target: meetingChanges.target,
        date: meetingChanges.date,
        memberId: meetingChanges.memberId,
        member: changedMember.name,
        before: meetingChanges.before,
        after: meetingChanges.after,
      })
      .from(meetingChanges)
      .leftJoin(user, eq(user.id, meetingChanges.userId))
      .leftJoin(changedMember, eq(changedMember.id, meetingChanges.memberId))
      .where(
        and(
          // A moved week is also found by the date it had.
          date
            ? or(
                eq(meetingChanges.date, date),
                sql`${meetingChanges.before}->>'date' = ${date}`
              )
            : undefined,
          // member is a week's presenter after the change; before holds the
          // one taken off.
          memberId
            ? or(
                eq(meetingChanges.memberId, memberId),
                sql`${meetingChanges.before}->>'presenterId' = ${memberId}`
              )
            : undefined
        )
      )
      .orderBy(desc(meetingChanges.at), desc(meetingChanges.id))
      .limit(limit)
    return { changes: rows }
  },
})
