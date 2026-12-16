import { and, desc, eq, inArray, isNull, ne } from "drizzle-orm"
import { z } from "zod"

import {
  cardChanged,
  dmChannels,
  markEnded,
  markJoined,
  settle,
  shownCalls,
} from "@/lib/actions/call-cards"
import {
  channelFor,
  requireActive,
  requireMember,
  sendChatMessage,
  whoOf,
} from "@/lib/actions/chat"
import {
  type Actor,
  defineAction,
  Refusal,
  runAction,
} from "@/lib/actions/define"
import { NAMES, namesOf, nicknamesOf } from "@/lib/actions/chat-names"
import { db } from "@/lib/db"
import { chatCalls, chatMembers, user } from "@/lib/db/schema"
import {
  CALL_CAMERA_LIMIT,
  CALL_MAX_PEOPLE,
  callIdentity,
  callPeople,
  callRoomName,
  callToken,
  closeCallRoom,
  livekitConfigured,
  memberOfIdentity,
  openCallRoom,
} from "@/lib/livekit"
import { meetConfigured } from "@/lib/meet"

// Voice and video calls in chat (issue 526). A call belongs to one channel
// or direct message; only its members may start one, get a token or see
// who is in it. The room lives on the lab's LiveKit server (the one meet
// uses), named call_<id>; meet keeps it out of its own lists and passes
// LiveKit's webhooks about it on to /api/chat/calls/webhook, which calls
// applyCallEvent here. A call is recorded, or has Stanny in it, only when
// someone in it asks (lib/actions/call-extras.ts).

export const callId = z.uuid("找不到這通通話")
const channelId = z.uuid("找不到這個頻道")

/** Only a member, in person: an agent never starts or joins a call. */
function requirePerson(actor: Actor) {
  if (actor.agent || actor.service) throw new Refusal("只有成員本人能通話")
}

/** The actor's channel, which they must have joined. */
async function joinedChannel(actor: Actor, id: string) {
  const found = await channelFor(actor, id)
  if (!found.me) throw new Refusal("你不在這個頻道裡，先加入")
  if (found.channel.archivedAt) throw new Refusal("頻道已封存")
  return found.channel
}

async function callById(id: string) {
  const [row] = await db.select().from(chatCalls).where(eq(chatCalls.id, id))
  if (!row) throw new Refusal("找不到這通通話")
  return row
}

/** A call still going on that the member, in person, is in right now. */
export async function callImIn(actor: Actor, id: string) {
  requirePerson(actor)
  await requireActive(actor)
  const call = await settle(await callById(id))
  // Not in the channel: the same answer as no such call.
  const channel = await joinedChannel(actor, call.channelId).catch(() => {
    throw new Refusal("找不到這通通話")
  })
  if (call.endedAt) throw new Refusal("通話已結束")
  const people = (await callPeople(call.room)) ?? []
  if (!people.some((p) => memberOfIdentity(p) === actor.userId))
    throw new Refusal("你不在這通通話裡")
  return { call, channel }
}

/** A call of a channel the actor is in, ended or not, the channel archived
 * or not. */
export async function callOfMine(actor: Actor, id: string) {
  const call = await callById(id)
  await requireMember(actor, call.channelId).catch((error) => {
    throw error instanceof Refusal ? new Refusal("找不到這通通話") : error
  })
  return call
}

export const listCalls = defineAction({
  name: "list_calls",
  title: "看通話",
  description:
    "Calls going on now in the channels and direct messages the member is in (or in one channel with channel_id, the newest 20 there, ended ones too): id, channel_id, message_id (its card on the timeline), state (ringing: a direct-message call the other has not picked up; active; ended; missed; declined; cancelled: the caller hung up before it had rung out), started_by, started_at, ended_at, minutes (once ended), in_call (the members in it now), recording (it is being recorded now), recorded (get_call_recordings has its recordings) and rings (it is ringing for the signed-in member now). Also the limits: max_people in a call and max_cameras on at once. " +
    NAMES,
  kind: "query",
  input: z.object({ channel_id: channelId.optional() }),
  run: async (actor, input) => {
    const who = whoOf(actor)
    if (input.channel_id) await channelFor(actor, input.channel_id)
    const memberships = await db
      .select({ id: chatMembers.channelId, notify: chatMembers.notify })
      .from(chatMembers)
      .where(
        who.kind === "agent"
          ? eq(chatMembers.agentId, who.id)
          : eq(chatMembers.userId, who.id)
      )
    const notify = new Map(memberships.map((m) => [m.id, m.notify]))
    const mine = memberships.map((m) => m.id)
    if (!input.channel_id && mine.length === 0)
      return {
        calls: [],
        max_people: CALL_MAX_PEOPLE,
        max_cameras: CALL_CAMERA_LIMIT,
      }
    const rows = await db
      .select()
      .from(chatCalls)
      .where(
        input.channel_id
          ? eq(chatCalls.channelId, input.channel_id)
          : and(isNull(chatCalls.endedAt), inArray(chatCalls.channelId, mine))
      )
      .orderBy(desc(chatCalls.startedAt))
      .limit(20)
    const settled = await Promise.all(rows.map(settle))
    const calls = await shownCalls(
      input.channel_id ? settled : settled.filter((c) => !c.endedAt),
      await dmChannels([...new Set(settled.map((r) => r.channelId))])
    )
    return {
      // A direct-message call rings a member who has not answered, unless
      // they muted that conversation.
      calls: calls.map((c) => ({
        ...c,
        rings:
          c.state === "ringing" &&
          who.kind === "user" &&
          c.started_by?.id !== who.id &&
          notify.get(c.channel_id) !== "none",
      })),
      max_people: CALL_MAX_PEOPLE,
      max_cameras: CALL_CAMERA_LIMIT,
    }
  },
})

export const startCall = defineAction({
  name: "start_call",
  title: "發起通話",
  description:
    "Starts a voice and video call in a channel or direct message the member is in, and posts its card on the timeline (everyone there is told as for a message; a direct message rings the other person while they have portal open). When a call is already going on there, returns that one instead. Only members in person, never agents. A call is recorded only when its starter turns that on (start_call_recording). Join it on portal.winlab.tw/chat; a call cannot be joined over MCP.",
  kind: "mutation",
  live: true,
  input: z.object({ channel_id: channelId }),
  run: async (actor, input) => {
    requirePerson(actor)
    await requireActive(actor)
    if (!livekitConfigured()) throw new Error("LiveKit is not configured")
    const channel = await joinedChannel(actor, input.channel_id)
    if (channel.kind === "dm") {
      const others = await db
        .select({ id: chatMembers.userId })
        .from(chatMembers)
        .where(
          and(
            eq(chatMembers.channelId, channel.id),
            ne(chatMembers.userId, actor.userId)
          )
        )
      if (others.length === 0) throw new Refusal("agent 不能通話")
    }
    const [open] = await db
      .select()
      .from(chatCalls)
      .where(
        and(eq(chatCalls.channelId, channel.id), isNull(chatCalls.endedAt))
      )
    if (open && !(await settle(open)).endedAt) {
      // Both hung up a direct-message call moments ago and its empty room
      // is still there: calling again is a new call, so it rings. LiveKit
      // is asked too: someone on their way in is not in it yet.
      const over =
        channel.kind === "dm" &&
        open.inCall.length === 0 &&
        open.joined.some((id) => id !== open.startedBy) &&
        !(await callPeople(open.room).catch(() => ["unknown"]))?.length
      if (!over)
        return { call_id: open.id, channel_id: channel.id, existing: true }
      await markEnded(open)
      await closeCallRoom(open.room)
    }
    const room = callRoomName()
    const [call] = await db
      .insert(chatCalls)
      .values({ channelId: channel.id, room, startedBy: actor.userId })
      .onConflictDoNothing()
      .returning()
    // Someone else started one at the same moment: join theirs.
    if (!call) {
      const [theirs] = await db
        .select()
        .from(chatCalls)
        .where(
          and(eq(chatCalls.channelId, channel.id), isNull(chatCalls.endedAt))
        )
      return { call_id: theirs.id, channel_id: channel.id, existing: true }
    }
    try {
      await openCallRoom(room, channel.id)
      const sent = await runAction(sendChatMessage, actor, {
        channel_id: channel.id,
        body: "發起了通話",
      })
      const [carded] = await db
        .update(chatCalls)
        .set({ messageId: sent.message_id })
        .where(eq(chatCalls.id, call.id))
        .returning()
      await cardChanged(carded)
    } catch (error) {
      await closeCallRoom(room).catch(() => {})
      await db.delete(chatCalls).where(eq(chatCalls.id, call.id))
      throw error
    }
    return { call_id: call.id, channel_id: channel.id, existing: false }
  },
})

export const getCallToken = defineAction({
  name: "get_call_token",
  title: "加入通話",
  description:
    "The LiveKit server URL and a short token for the signed-in member's browser to join a call in a channel they are in. Asking for it answers a direct-message call.",
  kind: "mutation",
  input: z.object({ call_id: callId }),
  run: async (actor, input) => {
    requirePerson(actor)
    await requireActive(actor)
    const call = await settle(await callById(input.call_id))
    // Not in the channel: the same answer as no such call.
    await joinedChannel(actor, call.channelId).catch(() => {
      throw new Refusal("找不到這通通話")
    })
    if (call.endedAt) throw new Refusal("通話已結束")
    await markJoined(call, actor.userId)
    const [me] = await db
      .select({ name: user.name })
      .from(user)
      .where(eq(user.id, actor.userId))
    const nicknames = await nicknamesOf([call.channelId])
    const names = namesOf(
      me?.name ?? "",
      null,
      nicknames(call.channelId, actor.userId)
    )
    const credentials = await callToken({
      room: call.room,
      identity: callIdentity(actor.userId),
      // LiveKit has one name per person: the one shown here, then the note.
      name: [names.display_name, names.note].filter(Boolean).join(" "),
    })
    return {
      call_id: call.id,
      ...credentials,
      max_cameras: CALL_CAMERA_LIMIT,
      can_record: meetConfigured() && call.startedBy === actor.userId,
    }
  },
  mcpExcludedBecause:
    "It mints a browser media credential for the member's own microphone and camera; an agent never joins a call.",
})

export const endCall = defineAction({
  name: "end_call",
  title: "結束通話",
  description:
    "Ends a call for everyone in it. In a direct message either person may (before picking up, it declines the call); in a channel only who started it. Members who only want to leave just hang up on the page.",
  kind: "mutation",
  live: true,
  input: z.object({ call_id: callId }),
  run: async (actor, input) => {
    requirePerson(actor)
    const call = await callById(input.call_id)
    const channel = await joinedChannel(actor, call.channelId).catch(() => {
      throw new Refusal("找不到這通通話")
    })
    if (call.endedAt) return { ended: true }
    if (channel.kind !== "dm" && call.startedBy !== actor.userId)
      throw new Refusal("只有發起的人能結束群組通話")
    const declining =
      channel.kind === "dm" &&
      call.startedBy !== actor.userId &&
      !call.joined.includes(actor.userId)
    // First the card, so it never reads the room's end as people leaving.
    await markEnded(call, { declinedBy: declining ? actor.userId : undefined })
    await closeCallRoom(call.room)
    return { ended: true }
  },
})
