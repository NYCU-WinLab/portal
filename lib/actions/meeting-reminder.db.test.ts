import { afterAll, beforeAll, expect, test } from "bun:test"
import { randomBytes } from "node:crypto"

// The door's meeting reminder on the day of the meeting, against a real,
// migrated Postgres named by DOOR_TEST_DATABASE_URL; skipped without one.
const url = process.env.DOOR_TEST_DATABASE_URL
if (url) process.env.DATABASE_URL = url

const TAG = `mrtest${randomBytes(3).toString("hex")}`

const { db } = await import("@/lib/db")
const { inArray } = await import("drizzle-orm")
const schema = await import("@/lib/db/schema")
const { meetingReminder } = await import("@/lib/actions/door-phrases")
const { speakerMeeting } = await import("@/lib/actions/door-greetings")
const { voiceTexts } = await import("@/lib/actions/door-voice")
const { taipeiToday } = await import("@/lib/leave-dates")

const today = taipeiToday()
const nextWeek = taipeiToday(new Date(Date.now() + 7 * 86_400_000))
let members: string[] = []

beforeAll(async () => {
  if (!url) return
  const rows = await db
    .insert(schema.user)
    .values(
      ["王今天", "王下週"].map((name, i) => ({
        name,
        username: `${TAG}-${i}`,
        email: `${i}@${TAG}.test`,
        emailVerified: true,
      }))
    )
    .returning({ id: schema.user.id })
  members = rows.map((row) => row.id)
  await db.insert(schema.meetings).values([
    { date: today, presenterId: members[0], location: "EC411" },
    { date: nextWeek, presenterId: members[1], location: "EC411" },
  ])
})

afterAll(async () => {
  if (!url) return
  await db
    .delete(schema.meetings)
    .where(inArray(schema.meetings.presenterId, members))
  await db.delete(schema.user).where(inArray(schema.user.id, members))
})

// The voice job used to skip today's meeting: at midnight it dropped the
// clip the door was about to play and recorded next week's instead.
test.skipIf(!url)("the clip kept on the day is today's reminder", async () => {
  const reminder = "10 分鐘後開會，報告人是今天，地點EC411"
  expect(await meetingReminder()).toBe(reminder)
  expect((await speakerMeeting())?.reminder).toBe(reminder)
  const kept = (await voiceTexts({ paused: true })).map((item) => item.text)
  expect(kept).toContain(reminder)
})
