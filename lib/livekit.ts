import { randomUUID } from "node:crypto"

import {
  AccessToken,
  AgentDispatchClient,
  DataPacket_Kind,
  EgressClient,
  EgressStatus,
  RoomServiceClient,
  TrackSource,
  WebhookReceiver,
  type WebhookEvent,
} from "livekit-server-sdk"

// livekit.winlab.tw, where Stanny (the lab voice assistant) talks with a
// member. Portal opens a room for one member, sends the Stanny agent into it
// with the member's credential in the dispatch metadata (only the agent reads
// that, never the browser or other participants), and hands the browser a
// join token. Off when the key is empty.

export const livekitConfigured = () =>
  Boolean(process.env.LIVEKIT_API_KEY && process.env.LIVEKIT_API_SECRET)

const url = () => process.env.LIVEKIT_URL ?? "wss://livekit.winlab.tw"

export const STANNY_AGENT = "stanny"

/** A new room's name; the session row records it before the room exists. */
export const stannyRoomName = () => `stanny-${randomUUID()}`

/** Stanny sent into the room; the browser joins with the token. */
export async function openStannyRoom(member: {
  room: string
  identity: string
  name: string
  credential: string
}): Promise<{ room: string; url: string; token: string }> {
  const key = process.env.LIVEKIT_API_KEY
  const secret = process.env.LIVEKIT_API_SECRET
  if (!key || !secret) throw new Error("LiveKit is not configured")
  const { room } = member
  const dispatch = new AgentDispatchClient(
    url().replace(/^ws/, "http"),
    key,
    secret
  )
  await dispatch.createDispatch(room, STANNY_AGENT, {
    metadata: JSON.stringify({ portal_token: member.credential }),
  })
  const token = new AccessToken(key, secret, {
    identity: member.identity,
    name: member.name,
    // Short: the page asks again on reconnect.
    ttl: "10m",
  })
  token.addGrant({
    room,
    roomJoin: true,
    canPublish: true,
    canSubscribe: true,
    canPublishData: false,
  })
  return { room, url: url(), token: await token.toJwt() }
}

// ---- Chat calls (issue 526) ----
// A call in a chat channel is a LiveKit room named `call_<id>`; meet keeps
// such rooms out of its lists, records and summarises one only when portal
// asks (issue 623), and passes their webhooks on to portal. Media goes browser to LiveKit directly.

function credentials() {
  const key = process.env.LIVEKIT_API_KEY
  const secret = process.env.LIVEKIT_API_SECRET
  if (!key || !secret) throw new Error("LiveKit is not configured")
  return { key, secret }
}

const rooms = () => {
  const { key, secret } = credentials()
  return new RoomServiceClient(url().replace(/^ws/, "http"), key, secret)
}

/** The most people in one call. With CALL_CAMERA_LIMIT, the largest call the
 * lab's 2-core LiveKit machine held in the load test of issue 526: 8 cameras
 * and 24 viewers kept the CPU at 37% (p50), and near 80% for a moment while
 * one person a second joined. 12 cameras and 24 viewers passed 70%. */
export const CALL_MAX_PEOPLE = Number(process.env.CALL_MAX_PEOPLE ?? 24)

/** The most cameras on at once in one call. A camera past this is taken
 * back by the server (enforceCameraLimit); the page says so before. Sized
 * from the load test in issue 526 and meet's README (Capacity). */
export const CALL_CAMERA_LIMIT = Number(process.env.CALL_CAMERA_LIMIT ?? 8)

/** Data topic that tells a member their camera was over the limit. */
export const CAMERA_LIMIT_TOPIC = "call.camera_limit"

export const callRoomName = () =>
  `call_${randomUUID().replace(/-/g, "").slice(0, 20)}`

export const isCallRoom = (name: string) => name.startsWith("call_")

/** How long a call's room stays after the last person left. */
export const CALL_EMPTY_SECONDS = 60

/** Opens a call's room. Nobody in it for 2 minutes, or the last person gone
 * for CALL_EMPTY_SECONDS, closes it. */
export async function openCallRoom(name: string, channelId: string) {
  await rooms().createRoom({
    name,
    metadata: JSON.stringify({ channel: channelId }),
    emptyTimeout: 2 * 60,
    departureTimeout: CALL_EMPTY_SECONDS,
    maxParticipants: CALL_MAX_PEOPLE,
  })
}

/** Marks a call's room as being recorded, or not. Everyone in the call sees
 * it on their page, and meet's summary service joins only while it is set. */
export async function markRecording(name: string, title: string | null) {
  const [room] = await rooms().listRooms([name])
  if (!room) return
  const { channel } = JSON.parse(room.metadata || "{}")
  await rooms().updateRoomMetadata(
    name,
    JSON.stringify(
      title === null ? { channel } : { channel, title, recording: true }
    )
  )
}

const egress = () => {
  const { key, secret } = credentials()
  return new EgressClient(url().replace(/^ws/, "http"), key, secret)
}

/** A recording that is starting or recording. One being saved is over: it
 * cannot be stopped, and LiveKit may list it as being saved for good. */
const recording = (e: { status: EgressStatus }) =>
  e.status === EgressStatus.EGRESS_STARTING ||
  e.status === EgressStatus.EGRESS_ACTIVE

/** The call rooms being recorded now. */
export async function recordedRooms() {
  const active = await egress().listEgress({ active: true })
  return new Set(
    active
      .filter(recording)
      .map((e) => e.roomName)
      .filter(isCallRoom)
  )
}

/** Stops whatever records a call's room; the file is kept. */
export async function stopRecording(name: string) {
  const active = await egress().listEgress({ roomName: name, active: true })
  for (const e of active.filter(recording))
    await egress()
      .stopEgress(e.egressId)
      .catch(() => null)
}

const dispatches = () => {
  const { key, secret } = credentials()
  return new AgentDispatchClient(url().replace(/^ws/, "http"), key, secret)
}

/** Kind of participant: an agent, which in a call is Stanny. */
const AGENT = 4

/** Sends Stanny into a call to listen and to answer when someone says its
 * name twice. It gets no member's credential. */
export async function inviteStanny(name: string, invitedBy: string) {
  const people = await rooms().listParticipants(name)
  if (people.some((p) => p.kind === AGENT)) return
  // One that no worker took, or whose Stanny left, must not join later too.
  await clearDispatches(name)
  await dispatches().createDispatch(name, STANNY_AGENT, {
    metadata: JSON.stringify({
      mode: "meeting",
      room: name,
      invited_by: invitedBy,
    }),
  })
}

async function clearDispatches(name: string) {
  for (const d of await dispatches().listDispatch(name))
    if (d.agentName === STANNY_AGENT)
      await dispatches()
        .deleteDispatch(d.id, name)
        .catch(() => null)
}

/** Takes Stanny out of a call; it stops listening at once. */
export async function dismissStanny(name: string) {
  await clearDispatches(name)
  for (const p of await rooms().listParticipants(name))
    if (p.kind === AGENT)
      await rooms()
        .removeParticipant(name, p.identity)
        .catch(() => null)
}

/** Whether a call's room is still open on the server. */
export async function callRoomOpen(name: string) {
  const list = await rooms().listRooms([name])
  return list.length > 0
}

/** People only: not egress, agents or hidden services. */
export const isPerson = (p: {
  identity: string
  kind?: number
  permission?: { hidden?: boolean }
}) => !p.kind && !p.permission?.hidden && p.identity.includes(".")

/** The identities in a call's room now, or null when the room is gone. */
export async function callPeople(name: string) {
  if (!(await callRoomOpen(name))) return null
  const people = await rooms().listParticipants(name)
  return people.filter(isPerson).map((p) => p.identity)
}

/** Disconnects everyone and closes a call's room; already gone is fine. */
export async function closeCallRoom(name: string) {
  await rooms()
    .deleteRoom(name)
    .catch((error: unknown) => {
      if (!/not.?found/i.test(String(error))) throw error
    })
}

/** A member's device in a call: `<member id>.<8 hex>`, so a laptop and a
 * phone can both be in. */
export const callIdentity = (userId: string) =>
  `${userId}.${randomUUID().slice(0, 8)}`

/** The member behind a call identity. */
export const memberOfIdentity = (identity: string) => identity.split(".")[0]

/** The token one member's browser joins one call with. Short: the client
 * asks again to rejoin, and LiveKit renews it while connected. */
export async function callToken(input: {
  room: string
  identity: string
  name: string
}) {
  const { key, secret } = credentials()
  const token = new AccessToken(key, secret, {
    identity: input.identity,
    name: input.name,
    ttl: "10m",
  })
  token.addGrant({
    room: input.room,
    roomJoin: true,
    canPublish: true,
    canSubscribe: true,
    canPublishData: true,
  })
  return { url: url(), token: await token.toJwt() }
}

/** Checks a LiveKit webhook's signature (meet passes them on untouched)
 * and returns the event, or throws. */
export async function receiveCallWebhook(
  body: string,
  authorization: string
): Promise<WebhookEvent> {
  const { key, secret } = credentials()
  return new WebhookReceiver(key, secret).receive(body, authorization)
}

const NO_CAMERA = [
  TrackSource.MICROPHONE,
  TrackSource.SCREEN_SHARE,
  TrackSource.SCREEN_SHARE_AUDIO,
]
const permission = (sources: TrackSource[]) => ({
  canPublish: true,
  canSubscribe: true,
  canPublishData: true,
  // Empty means every source, as the join token gives.
  canPublishSources: sources,
})
const cameraBlocked = (sources?: TrackSource[]) =>
  !!sources?.length && !sources.includes(TrackSource.CAMERA)

/**
 * Keeps a call within CALL_CAMERA_LIMIT cameras on the server, whatever
 * the page does. Called when a camera is published (by `publisher`) or
 * unpublished in a call. Over the limit, the camera just published loses
 * the right to publish (LiveKit unpublishes it) and its owner is told on a
 * data topic. Back under it, whoever lost that right gets it again.
 */
export async function enforceCameraLimit(room: string, publisher?: string) {
  const client = rooms()
  const people = await client.listParticipants(room)
  // A camera just taken back may still be listed for a moment: it no longer
  // counts, or two published at once would both be taken back.
  const cameras = people
    .filter((p) => !cameraBlocked(p.permission?.canPublishSources))
    .flatMap((p) => p.tracks)
    .filter((t) => t.source === TrackSource.CAMERA).length
  if (publisher && cameras > CALL_CAMERA_LIMIT) {
    await client.updateParticipant(room, publisher, {
      permission: permission(NO_CAMERA),
    })
    await client.sendData(
      room,
      new TextEncoder().encode(String(CALL_CAMERA_LIMIT)),
      DataPacket_Kind.RELIABLE,
      { destinationIdentities: [publisher], topic: CAMERA_LIMIT_TOPIC }
    )
    return
  }
  if (cameras < CALL_CAMERA_LIMIT)
    for (const p of people)
      if (cameraBlocked(p.permission?.canPublishSources))
        await client.updateParticipant(room, p.identity, {
          permission: permission([]),
        })
}
