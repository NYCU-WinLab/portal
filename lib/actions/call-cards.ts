import { and, eq, inArray, isNull, sql } from "drizzle-orm"
import { TrackSource, type WebhookEvent } from "livekit-server-sdk"

import { announceChange } from "@/lib/actions/changes"
import { namesOf, nicknamesOf } from "@/lib/actions/chat-names"
import { queueChatEvents } from "@/lib/actions/inbox-events"
import { db } from "@/lib/db"
import {
  chatCalls,
  chatChannels,
  chatMembers,
  memberAvatars,
  user,
} from "@/lib/db/schema"
import {
  CALL_EMPTY_SECONDS,
  callPeople,
  callRoomOpen,
  closeCallRoom,
  enforceCameraLimit,
  isCallRoom,
  isPerson,
  livekitConfigured,
  markRecording,
  memberOfIdentity,
  recordedRooms,
  stopRecording,
} from "@/lib/livekit"
import { emitErrorLog } from "@/lib/otel"

// The state of chat calls (issue 526) and their cards on the timeline,
// apart from the actions in calls.ts so list_messages (chat.ts) can show
// a card without importing the actions that post one.

export type CallRow = typeof chatCalls.$inferSelect

/** How long a direct-message call rings before it is missed. The caller's
 * page ends it then; reconcileCalls does when that page is gone. */
export const RING_SECONDS = 45

/** Members of a channel (people, not agents), for telling them a card
 * changed. */
async function peopleIn(channel: string) {
  const rows = await db
    .select({ userId: chatMembers.userId })
    .from(chatMembers)
    .where(eq(chatMembers.channelId, channel))
  return rows.flatMap((r) => (r.userId ? [r.userId] : []))
}

/** Tells the members' open pages a call changed: its card in the channel,
 * and the mark in every page's channel list. */
export async function cardChanged(call: CallRow) {
  if (!call.messageId) return
  const at = { channelId: call.channelId, messageId: call.messageId }
  const to = { users: await peopleIn(call.channelId), agents: [] }
  await queueChatEvents(db, "chat.message.updated", at, to)
  await queueChatEvents(db, "chat.channel.updated", at, to)
  // Webhooks come in outside runAction, which would announce it: without
  // this the open pages' event streams do not look.
  await announceChange("chat:call_card")
}

/** Closes a call in the database (once) and tells its channel. A room that
 * closed by itself had been empty for a while: the call ended when the last
 * person left, not now. */
export async function markEnded(
  call: CallRow,
  { declinedBy, emptied }: { declinedBy?: string; emptied?: boolean } = {}
) {
  const end = emptied
    ? sql`greatest(${chatCalls.startedAt}, now() - make_interval(secs => ${CALL_EMPTY_SECONDS}))`
    : sql`now()`
  const [ended] = await db
    .update(chatCalls)
    .set({
      endedAt: sql`coalesce(${chatCalls.endedAt}, ${end})`,
      inCall: [],
      // The room's end ends its recording.
      recordingSince: null,
      recordingEgress: null,
      ...(declinedBy && { declinedBy }),
    })
    .where(eq(chatCalls.id, call.id))
    .returning()
  if (!call.endedAt) await cardChanged(ended)
  return ended
}

/** A call the database thinks is open but whose room is gone (a webhook
 * lost on the way) is closed here. Only rooms older than a minute: a new
 * one may not be on the server yet. */
export async function settle(call: CallRow) {
  if (call.endedAt || Date.now() - call.startedAt.getTime() < 60_000)
    return call
  if (await callRoomOpen(call.room).catch(() => true)) return call
  return markEnded(call, { emptied: true })
}

/**
 * Writes down that a member is joining, at the moment they get their token:
 * a direct-message call is answered when the other person presses, so every
 * device they have stops ringing then, whether or not LiveKit's webhook
 * about it gets here.
 */
export async function markJoined(call: CallRow, userId: string) {
  const [row] = await db
    .update(chatCalls)
    .set({ joined: sql`array_append(${chatCalls.joined}, ${userId}::uuid)` })
    .where(
      and(
        eq(chatCalls.id, call.id),
        isNull(chatCalls.endedAt),
        sql`not (${userId}::uuid = any(${chatCalls.joined}))`
      )
    )
    .returning()
  if (row) await cardChanged(row)
}

/** Ends a call's recording, or tidies up after one that ended by itself (a
 * meeting needed the recorder, or it failed), and tells everyone. */
export async function endRecording(call: CallRow) {
  const [row] = await db
    .update(chatCalls)
    .set({ recordingSince: null, recordingEgress: null })
    .where(eq(chatCalls.id, call.id))
    .returning()
  await stopRecording(call.room)
  await markRecording(call.room, null)
  if (row && call.recordingSince) await cardChanged(row)
}

/** How long a recording may take to show on the server. */
const RECORDING_START_MS = 30_000

/** Puts right a recording whose webhook was lost: the mark of one that is
 * over, one left running with nobody in the call, and one that runs without
 * the call saying so. */
async function reconcileRecording(
  seen: CallRow,
  recorded: Set<string>,
  people: string[]
) {
  const running = recorded.has(seen.room)
  if (!running && !seen.recordingSince) return
  // Read again: it may have started or stopped since.
  const [call] = await db
    .select()
    .from(chatCalls)
    .where(and(eq(chatCalls.id, seen.id), isNull(chatCalls.endedAt)))
  if (!call) return
  const since = call.recordingSince?.getTime()
  if (
    since === undefined
      ? running
      : people.length === 0 ||
        (!running && Date.now() - since > RECORDING_START_MS)
  )
    await endRecording(call)
}

const unanswered = (call: CallRow) =>
  call.joined.every((id) => id === call.startedBy)

const RECONCILE_MS = 10_000

/**
 * Compares every open call with its room on LiveKit and puts right what a
 * lost webhook left behind (portal restarts on every deploy, and LiveKit
 * gives up after a few tries): who is in it, whether it was answered, and
 * that it is over. Also ends a direct-message call nobody answered when the
 * caller's page is not there to do it.
 */
export async function reconcileCalls() {
  const open = await db
    .select()
    .from(chatCalls)
    .where(isNull(chatCalls.endedAt))
  if (!open.length) return
  const dms = await dmChannels([...new Set(open.map((c) => c.channelId))])
  const recorded = await recordedRooms()
  for (const call of open) {
    const age = Date.now() - call.startedAt.getTime()
    const people = await callPeople(call.room)
    if (!people) {
      // A new room may not be on the server yet.
      if (age > 60_000) await markEnded(call, { emptied: true })
      continue
    }
    const joined = [
      ...new Set([...call.joined, ...people.map(memberOfIdentity)]),
    ]
    if (dms.has(call.channelId) && unanswered({ ...call, joined })) {
      const hungUp = joined.length > 0 && !people.length && age > 15_000
      if (hungUp || age > (RING_SECONDS + 5) * 1000) {
        await markEnded(call)
        await closeCallRoom(call.room)
        continue
      }
    }
    await reconcileRecording(call, recorded, people)
    const same =
      joined.length === call.joined.length &&
      people.length === call.inCall.length &&
      people.every((id) => call.inCall.includes(id))
    if (same) continue
    const [row] = await db
      .update(chatCalls)
      .set({ inCall: people, joined })
      .where(
        and(
          eq(chatCalls.id, call.id),
          isNull(chatCalls.endedAt),
          // A webhook got in since the read: it knows better.
          eq(chatCalls.inCall, call.inCall),
          eq(chatCalls.joined, call.joined)
        )
      )
      .returning()
    if (row) await cardChanged(row)
  }
}

/** Reconciles at once (what was lost while portal restarted) and then every
 * 10 seconds; LiveKit is asked only while a call is open. */
export function startCallReconcile() {
  if (!livekitConfigured()) return
  let running = false
  const run = async () => {
    if (running) return
    running = true
    try {
      await reconcileCalls()
    } catch (error) {
      emitErrorLog(error, { step: "reconcile calls" })
    } finally {
      running = false
    }
  }
  setInterval(() => void run(), RECONCILE_MS).unref()
  void run()
}

/** cancelled: the caller hung up before it had rung out. */
export type CallState =
  "ringing" | "active" | "ended" | "missed" | "declined" | "cancelled"

/** How a call shows on its card and in lists. */
export async function shownCalls(rows: CallRow[], dm: Set<string>) {
  const ids = [
    ...new Set(
      rows.flatMap((r) => [
        ...(r.startedBy ? [r.startedBy] : []),
        ...r.inCall.map(memberOfIdentity),
      ])
    ),
  ]
  const people = ids.length
    ? await db
        .select({ id: user.id, name: user.name, avatar: memberAvatars.version })
        .from(user)
        .leftJoin(memberAvatars, eq(memberAvatars.userId, user.id))
        .where(inArray(user.id, ids))
    : []
  const byId = new Map(people.map((p) => [p.id, p]))
  const nicknames = await nicknamesOf(rows.map((r) => r.channelId))
  const named = (channel: string, id: string) =>
    namesOf(byId.get(id)?.name ?? "", null, nicknames(channel, id))
  return rows.map((r) => {
    const others = r.joined.filter((id) => id !== r.startedBy)
    const isDm = dm.has(r.channelId)
    const state: CallState = r.endedAt
      ? r.declinedBy
        ? "declined"
        : isDm && others.length === 0
          ? r.endedAt.getTime() - r.startedAt.getTime() <
            (RING_SECONDS - 2) * 1000
            ? "cancelled"
            : "missed"
          : "ended"
      : isDm && others.length === 0
        ? "ringing"
        : "active"
    const inCall = [...new Set(r.inCall.map(memberOfIdentity))]
    return {
      id: r.id,
      channel_id: r.channelId,
      message_id: r.messageId,
      state,
      started_by: r.startedBy
        ? { id: r.startedBy, ...named(r.channelId, r.startedBy) }
        : null,
      started_at: r.startedAt.toISOString(),
      ended_at: r.endedAt?.toISOString() ?? null,
      /** Whole minutes from start to end, at least 1, once it ended. */
      minutes: r.endedAt
        ? Math.max(
            1,
            Math.round((r.endedAt.getTime() - r.startedAt.getTime()) / 60_000)
          )
        : null,
      /** Being recorded now. */
      recording: !r.endedAt && !!r.recordingSince,
      /** Was recorded: get_call_recordings has it. */
      recorded: r.recorded,
      in_call: inCall.map((id) => ({
        id,
        ...named(r.channelId, id),
        avatar: byId.get(id)?.avatar ?? null,
      })),
    }
  })
}

export type ShownCall = Awaited<ReturnType<typeof shownCalls>>[number]

export async function dmChannels(ids: string[]) {
  if (!ids.length) return new Set<string>()
  const rows = await db
    .select({ id: chatChannels.id })
    .from(chatChannels)
    .where(and(eq(chatChannels.kind, "dm"), inArray(chatChannels.id, ids)))
  return new Set(rows.map((r) => r.id))
}

/** The calls whose cards are these messages, for list_messages. */
export async function callsFor(messageIds: string[]) {
  if (!messageIds.length) return new Map<string, ShownCall>()
  const rows = await db
    .select()
    .from(chatCalls)
    .where(inArray(chatCalls.messageId, messageIds))
  if (!rows.length) return new Map<string, ShownCall>()
  const settled = await Promise.all(rows.map(settle))
  const shown = await shownCalls(
    settled,
    await dmChannels([...new Set(settled.map((r) => r.channelId))])
  )
  return new Map(shown.map((c) => [c.message_id!, c]))
}

/**
 * One LiveKit webhook about a call room, checked already: who is in the
 * call, the camera limit, and the call's end. Outside the action registry:
 * only the webhook route calls it, and it changes nothing a member asked
 * for. Its card changes reach open pages through the chat event stream.
 */
export async function applyCallEvent(event: WebhookEvent) {
  // An event about a recording names its room in the recording.
  const room = event.room?.name || (event.egressInfo?.roomName ?? "")
  if (!isCallRoom(room)) return
  const [call] = await db
    .select()
    .from(chatCalls)
    .where(eq(chatCalls.room, room))
  if (!call) return
  const p = event.participant
  const person = p && isPerson(p)
  if (event.event === "egress_ended") {
    // Not a recording started after the one that ended.
    if (event.egressInfo?.egressId === call.recordingEgress)
      await endRecording(call)
    return
  }
  if (event.event === "room_finished") {
    await markEnded(call, { emptied: call.inCall.length === 0 })
    return
  }
  if (event.event === "participant_joined" && person && !call.endedAt) {
    const [row] = await db
      .update(chatCalls)
      .set({
        inCall: sql`array_append(array_remove(${chatCalls.inCall}, ${p.identity}), ${p.identity})`,
        joined: sql`case when ${memberOfIdentity(p.identity)}::uuid = any(${chatCalls.joined}) then ${chatCalls.joined} else array_append(${chatCalls.joined}, ${memberOfIdentity(p.identity)}::uuid) end`,
      })
      .where(eq(chatCalls.id, call.id))
      .returning()
    await cardChanged(row)
    return
  }
  if (event.event === "participant_left" && person) {
    const [row] = await db
      .update(chatCalls)
      .set({ inCall: sql`array_remove(${chatCalls.inCall}, ${p.identity})` })
      .where(eq(chatCalls.id, call.id))
      .returning()
    // The caller hung up before anyone answered: stop ringing now, not
    // when the empty room times out.
    if (
      !row.endedAt &&
      row.inCall.length === 0 &&
      unanswered(row) &&
      (await dmChannels([row.channelId])).size
    ) {
      await markEnded(row)
      await closeCallRoom(room)
      return
    }
    if (row.recordingSince && row.inCall.length === 0) await endRecording(row)
    else await cardChanged(row)
    return
  }
  const camera = event.track?.source === TrackSource.CAMERA
  if (event.event === "track_published" && camera && p)
    await enforceCameraLimit(room, p.identity)
  else if (event.event === "track_unpublished" && camera)
    await enforceCameraLimit(room)
}
