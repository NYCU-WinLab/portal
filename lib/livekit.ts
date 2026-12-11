import { randomUUID } from "node:crypto"

import { AccessToken, AgentDispatchClient } from "livekit-server-sdk"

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
