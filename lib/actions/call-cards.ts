import { and, eq, inArray, sql } from "drizzle-orm"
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
  callRoomOpen,
  closeCallRoom,
  enforceCameraLimit,
  isCallRoom,
  memberOfIdentity,
} from "@/lib/livekit"

// The state of chat calls (issue 526) and their cards on the timeline,
// apart from the actions in calls.ts so list_messages (chat.ts) can show
// a card without importing the actions that post one.

export type CallRow = typeof chatCalls.$inferSelect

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

/** Closes a call in the database (once) and tells its channel. */
export async function markEnded(call: CallRow, declinedBy?: string) {
  const [ended] = await db
    .update(chatCalls)
    .set({
      endedAt: sql`coalesce(${chatCalls.endedAt}, now())`,
      inCall: [],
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
  return markEnded(call)
}

export type CallState = "ringing" | "active" | "ended" | "missed" | "declined"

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
          ? "missed"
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
  const room = event.room?.name ?? ""
  if (!isCallRoom(room)) return
  const [call] = await db
    .select()
    .from(chatCalls)
    .where(eq(chatCalls.room, room))
  if (!call) return
  const p = event.participant
  // People only: not egress, agents or hidden services.
  const person =
    p && !p.kind && !p.permission?.hidden && p.identity.includes(".")
  if (event.event === "room_finished") {
    await markEnded(call)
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
      row.joined.every((id) => id === row.startedBy) &&
      (await dmChannels([row.channelId])).size
    ) {
      await markEnded(row)
      await closeCallRoom(room)
      return
    }
    await cardChanged(row)
    return
  }
  const camera = event.track?.source === TrackSource.CAMERA
  if (event.event === "track_published" && camera && p)
    await enforceCameraLimit(room, p.identity)
  else if (event.event === "track_unpublished" && camera)
    await enforceCameraLimit(room)
}
