import { createHash, randomBytes } from "node:crypto"

import { and, eq, gt, isNull, lt, sql } from "drizzle-orm"
import { z } from "zod"

import { defineAction, Refusal } from "@/lib/actions/define"
import type { ApiApp } from "@/lib/api-apps"
import { isLabMemberNow } from "@/lib/auth/member"
import { db } from "@/lib/db"
import { stannySessions, user } from "@/lib/db/schema"
import {
  livekitConfigured,
  openStannyRoom,
  stannyRoomName,
} from "@/lib/livekit"

// Stanny, the lab voice assistant, acts for the member who is talking to
// it. Opening /stanny makes a "wst_" credential that runs as that member,
// only for the actions below and only for an hour, and sends Stanny into a
// fresh LiveKit room with it. Stanny reads back every change (a song the
// whole lab hears, a booking that mails people, a leave) and waits for a
// yes before calling it.

export const STANNY_ACTIONS = [
  // Who is talking, and lab-wide news.
  "whoami",
  "get_profile",
  "list_announcements",
  "list_release_notes",
  "get_next_lab_meeting",
  "list_lab_meetings",
  "list_lab_meeting_stats",
  "list_presenters",
  "list_papers",
  "list_paper_tags",
  "list_project_groups",
  "list_standing_meetings",
  // The rooms. get_member_calendar stays off: it returns the member's
  // signed feed URL, which outlives the session.
  "list_room_availability",
  "list_meetings",
  "list_invited_bookings",
  "get_booking_agenda",
  "book_meeting",
  "move_meeting",
  "update_meeting",
  "cancel_meeting",
  "update_my_lab_meeting",
  // The lab music player.
  "now_playing",
  "list_queue",
  "list_played",
  "list_activity",
  "list_liked_songs",
  "get_lyrics",
  "search_music",
  "add_song",
  "add_playlist",
  "play_next",
  "previous_song",
  "skip_song",
  "remove_song",
  "clear_queue",
  "set_paused",
  "set_volume",
  "set_autoplay",
  "like_song",
  "unlike_song",
  // Lunch orders.
  "list_bento_orders",
  "get_bento_order",
  "list_bento_restaurants",
  "get_bento_restaurant",
  "get_bento_stats",
  "add_bento_order_item",
  "remove_bento_order_item",
  "rate_bento_dish",
  "copy_bento_order",
  // Leave from a lab meeting.
  "list_leaves",
  "create_leave",
  "delete_leave",
  // Small things.
  "list_home_pins",
  "set_home_pin",
  "list_game_leaderboard",
  "get_member_avatar",
] as const

// The apps those actions live in (lib/actions/registry.ts), so listing
// actions shows a session no more than it can act on.
// scripts/stanny-actions.test.ts keeps both lists in step with the registry.
export const STANNY_APPS = [
  "profile",
  "bulletin",
  "meetings",
  "music",
  "bento",
  "leave",
  "games",
  "avatars",
] as const satisfies ApiApp[]

// A voice session (issue 596) also reads and writes the member's memory,
// which moved here from the Mac Studio. Stanny's own code calls these; the
// voice agent keeps them out of its model's portal_action (OWN_CODE_ONLY in
// NYCU-WinLab/stanny), so only that code sets closeness points or forgets.
export const STANNY_VOICE_ACTIONS = [
  ...STANNY_ACTIONS,
  "get_stanny_memory",
  "remember_stanny_fact",
  "forget_stanny_memory",
  "add_stanny_episode",
  "save_stanny_profile",
] as const

export const STANNY_VOICE_APPS = [
  ...STANNY_APPS,
  "stanny",
] as const satisfies ApiApp[]

// A dm session is the text Stanny in a member's direct message with it:
// the voice list, plus the cost ledger and its own dm. It has no
// portal_action at all.
export const STANNY_DM_ACTIONS = [
  ...STANNY_VOICE_ACTIONS,
  "record_stanny_usage",
  "get_stanny_budget",
  "list_stanny_dm",
  "post_stanny_reply",
] as const

export const STANNY_DM_APPS = STANNY_VOICE_APPS

// A channel session is Stanny answering an @mention in a channel (issue
// 711): everyone there reads the answer, so only what every member may see
// anyway, no memory, and one write, queuing a song at the end. search is
// left out (it returns the asker's own messages and photos); search_wiki
// reads the wiki alone.
export const STANNY_CHANNEL_ACTIONS = [
  "list_announcements",
  "get_next_lab_meeting",
  "list_lab_meetings",
  "list_papers",
  "list_room_availability",
  "now_playing",
  "list_queue",
  "list_bento_orders",
  "get_bento_order",
  "search_wiki",
  "get_wiki_page",
  "search_music",
  "add_song",
  "get_card",
  "record_stanny_usage",
  "get_stanny_budget",
  "get_stanny_question",
  "post_stanny_answer",
] as const

export const STANNY_CHANNEL_APPS = [
  "bulletin",
  "meetings",
  "music",
  "bento",
  "wiki",
  "chat",
  "stanny",
] as const satisfies ApiApp[]

/** What a session on this surface may call. A meeting session gets
 * nothing until one is built for it. */
export function stannySessionAccess(surface: string) {
  if (surface === "voice")
    return { apps: [...STANNY_VOICE_APPS], actions: [...STANNY_VOICE_ACTIONS] }
  if (surface === "dm")
    return { apps: [...STANNY_DM_APPS], actions: [...STANNY_DM_ACTIONS] }
  if (surface === "channel")
    return {
      apps: [...STANNY_CHANNEL_APPS],
      actions: [...STANNY_CHANNEL_ACTIONS],
    }
  return { apps: [], actions: [] }
}

const PREFIX = "wst_"
const TOKEN = /^wst_[A-Za-z0-9_-]{43}$/
const LIFETIME_MINUTES = 60

// A reload loop on /stanny must not take every agent slot: at most
// START_LIMIT starts per member per START_WINDOW_MINUTES, counted from
// stanny_sessions.created_at. Rows expired for PRUNE_AFTER_DAYS are long dead
// and deleted on the member's next start.
export const START_LIMIT = 6
export const START_WINDOW_MINUTES = 10
export const PRUNE_AFTER_DAYS = 1

/** Whether a member with this many starts inside the window may start again. */
export const mayStartStannySession = (recentStarts: number) =>
  recentStarts < START_LIMIT

const hash = (token: string) => createHash("sha256").update(token).digest("hex")

export const startStannySession = defineAction({
  name: "start_stanny_session",
  title: "開始跟 Stanny 聊天",
  description:
    "Opens a voice room with Stanny for the signed-in member and returns the browser join token. Stanny gets a one-hour credential limited to a fixed list of actions; the member's earlier Stanny sessions are revoked once the new room has started.",
  kind: "mutation",
  // Nobody else's page changes, and a call is nobody else's business.
  quiet: true,
  mcpExcludedBecause:
    "it mints a credential that acts as the member; only the /stanny page opens it, so it never passes through another agent",
  input: z.object({}),
  run: async (actor) => {
    if (!livekitConfigured()) throw new Error("LiveKit is not configured")
    if (!(await isLabMemberNow(actor.userId)))
      throw new Refusal("只有實驗室成員可以跟 Stanny 聊天")
    const [member] = await db
      .select({ username: user.username, name: user.name })
      .from(user)
      .where(eq(user.id, actor.userId))
      .limit(1)
    if (!member?.username) throw new Refusal("你的帳號還沒有使用者名稱")
    const credential = PREFIX + randomBytes(32).toString("base64url")
    const room = stannyRoomName()
    // Committed before LiveKit hears of the credential, so the agent can use
    // it from its first call. The member's older sessions stay live until
    // the room has started, so a failed opening never ends a working call;
    // the lock orders two pages opening at once.
    const [session] = await db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext('stanny_sessions'), hashtext(${actor.userId}))`
      )
      await tx
        .delete(stannySessions)
        .where(
          and(
            eq(stannySessions.userId, actor.userId),
            lt(
              stannySessions.expiresAt,
              sql`now() - make_interval(days => ${PRUNE_AFTER_DAYS})`
            )
          )
        )
      const [{ recent }] = await tx
        .select({ recent: sql<number>`count(*)::int` })
        .from(stannySessions)
        .where(
          and(
            eq(stannySessions.userId, actor.userId),
            eq(stannySessions.surface, "voice"),
            gt(
              stannySessions.createdAt,
              sql`now() - make_interval(mins => ${START_WINDOW_MINUTES})`
            )
          )
        )
      if (!mayStartStannySession(recent))
        throw new Refusal("開太多次了，請稍後幾分鐘再試")
      return tx
        .insert(stannySessions)
        .values({
          userId: actor.userId,
          tokenHash: hash(credential),
          room,
          surface: "voice",
          // The clock inside the lock, not the transaction start, so a later
          // opening always has a later created_at (see the revoke below).
          createdAt: sql`clock_timestamp()`,
          expiresAt: sql`now() + make_interval(mins => ${LIFETIME_MINUTES})`,
        })
        .returning({ id: stannySessions.id })
    })
    let opened
    try {
      opened = await openStannyRoom({
        room,
        identity: member.username,
        name: member.name,
        credential,
      })
    } catch (error) {
      // LiveKit may or may not have the credential now: end it either way.
      await revokeStannySession(session.id)
      throw error
    }
    // The new room runs: now the member's older sessions can end. Only
    // older ones: a page opened after this one may already have started, and
    // finishing late must not end it.
    await db
      .update(stannySessions)
      .set({ revokedAt: sql`now()` })
      .where(
        and(
          eq(stannySessions.userId, actor.userId),
          // Only voice: a dm session (issue 596) lives beside a call.
          eq(stannySessions.surface, "voice"),
          lt(
            stannySessions.createdAt,
            sql`(select created_at from stanny_sessions where id = ${session.id})`
          ),
          isNull(stannySessions.revokedAt)
        )
      )
    return { url: opened.url, token: opened.token }
  },
})

/** Checks a Stanny credential for the HTTP API: live, not revoked, and its
 * member still in the lab. Null when it is not one. */
export async function checkStannySession(token: string) {
  if (!TOKEN.test(token)) return null
  const [row] = await db
    .select({
      id: stannySessions.id,
      userId: stannySessions.userId,
      surface: stannySessions.surface,
    })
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

/** Ends one session now; used when its room could not be opened and when
 * its member has left the lab. */
export async function revokeStannySession(id: string) {
  await db
    .update(stannySessions)
    .set({ revokedAt: sql`now()` })
    .where(and(eq(stannySessions.id, id), isNull(stannySessions.revokedAt)))
}

/** Asked again right before an action runs, since the request body may
 * arrive minutes after the key was checked: the session is still live and
 * Keycloak still calls its member a member. "unknown" when Keycloak cannot
 * say; the caller refuses then too. */
export async function stannySessionUsable(
  id: string,
  userId: string
): Promise<"ok" | "gone" | "unknown"> {
  if (!(await stannySessionLive(id))) return "gone"
  try {
    if (await isLabMemberNow(userId)) return "ok"
  } catch {
    return "unknown"
  }
  await revokeStannySession(id)
  return "gone"
}

async function stannySessionLive(id: string) {
  const [row] = await db
    .select({ id: stannySessions.id })
    .from(stannySessions)
    .where(
      and(
        eq(stannySessions.id, id),
        isNull(stannySessions.revokedAt),
        gt(stannySessions.expiresAt, sql`now()`)
      )
    )
    .limit(1)
  return Boolean(row)
}
