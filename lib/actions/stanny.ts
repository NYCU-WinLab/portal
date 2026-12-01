import { createHash, randomBytes } from "node:crypto"

import { and, eq, gt, isNull, sql } from "drizzle-orm"
import { z } from "zod"

import { defineAction, Refusal } from "@/lib/actions/define"
import type { ApiApp } from "@/lib/api-apps"
import { isLabMember } from "@/lib/auth/member"
import { db } from "@/lib/db"
import { stannySessions, user } from "@/lib/db/schema"
import { livekitConfigured, openStannyRoom } from "@/lib/livekit"

// Stanny, the lab voice assistant, acts for the member who is talking to
// it. Opening /stanny makes a "wst_" credential that runs as that member,
// only for the actions below and only for an hour, and sends Stanny into a
// fresh LiveKit room with it. Stanny reads back every change (a song the
// whole lab hears, a booking that mails people, a leave) and waits for a
// yes before calling it.

export const STANNY_ACTIONS = [
  // Who is talking, and lab-wide news.
  "whoami",
  "list_announcements",
  "get_next_lab_meeting",
  "list_lab_meetings",
  "list_presenters",
  // Their calendar and the rooms.
  "get_member_calendar",
  "list_room_availability",
  "list_meetings",
  "book_meeting",
  "cancel_meeting",
  // The lab music player.
  "now_playing",
  "list_queue",
  "search_music",
  "add_song",
  "skip_song",
  // Lunch orders.
  "list_bento_orders",
  "get_bento_order",
  "add_bento_order_item",
  "remove_bento_order_item",
  // Leave from a lab meeting.
  "list_leaves",
  "create_leave",
  "delete_leave",
] as const

// The apps those actions live in (lib/actions/registry.ts), so the change
// stream (/api/events) shows a session no more than it can act on.
// scripts/stanny-actions.test.ts keeps both lists in step with the registry.
export const STANNY_APPS = [
  "profile",
  "bulletin",
  "meetings",
  "calendar",
  "music",
  "bento",
  "leave",
] as const satisfies ApiApp[]

const PREFIX = "wst_"
const TOKEN = /^wst_[A-Za-z0-9_-]{43}$/
const LIFETIME_MINUTES = 60

const hash = (token: string) => createHash("sha256").update(token).digest("hex")

export const startStannySession = defineAction({
  name: "start_stanny_session",
  title: "開始跟 Stanny 聊天",
  description:
    "Opens a voice room with Stanny for the signed-in member and returns the browser join token. Stanny gets a one-hour credential limited to a fixed list of actions; any earlier Stanny session of the member is revoked.",
  kind: "mutation",
  mcpExcludedBecause:
    "it mints a credential that acts as the member; only the /stanny page opens it, so it never passes through another agent",
  input: z.object({}),
  run: async (actor) => {
    if (!livekitConfigured()) throw new Error("LiveKit is not configured")
    if (!(await isLabMember(actor.userId)))
      throw new Refusal("只有實驗室成員可以跟 Stanny 聊天")
    const [member] = await db
      .select({ username: user.username, name: user.name })
      .from(user)
      .where(eq(user.id, actor.userId))
      .limit(1)
    if (!member?.username) throw new Refusal("你的帳號還沒有使用者名稱")
    const credential = PREFIX + randomBytes(32).toString("base64url")
    const opened = await db.transaction(async (tx) => {
      await tx
        .update(stannySessions)
        .set({ revokedAt: sql`now()` })
        .where(
          and(
            eq(stannySessions.userId, actor.userId),
            isNull(stannySessions.revokedAt)
          )
        )
      // Dispatch inside the transaction: if LiveKit fails, no credential is left behind.
      const room = await openStannyRoom({
        identity: member.username!,
        name: member.name,
        credential,
      })
      await tx.insert(stannySessions).values({
        userId: actor.userId,
        tokenHash: hash(credential),
        room: room.room,
        expiresAt: sql`now() + make_interval(mins => ${LIFETIME_MINUTES})`,
      })
      return room
    })
    return { url: opened.url, token: opened.token }
  },
})

/** Checks a Stanny credential for the HTTP API: live, not revoked, and its
 * member still in the lab. Null when it is not one. */
export async function checkStannySession(token: string) {
  if (!TOKEN.test(token)) return null
  const [row] = await db
    .select({ id: stannySessions.id, userId: stannySessions.userId })
    .from(stannySessions)
    .where(
      and(
        eq(stannySessions.tokenHash, hash(token)),
        isNull(stannySessions.revokedAt),
        gt(stannySessions.expiresAt, sql`now()`)
      )
    )
    .limit(1)
  return row ?? null
}
