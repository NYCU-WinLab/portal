import { z } from "zod"

import { Refusal } from "@/lib/actions/define"
import { startStannyChannelSession } from "@/lib/actions/stanny-channel"
import { isStannyWorker, startStannyDmSession } from "@/lib/actions/stanny-chat"

// POST with "Authorization: Bearer <STANNY_WORKER_TOKEN>" and
// {"channel_id": "<a member's dm with Stanny>"}: a short session for that
// member, bound to that dm (issue 596). With "message_id" too: a session
// for the member who @mentioned Stanny in that channel, bound to that one
// question (issue 711); 429 when they asked too often this hour, which the
// portal has already told them. The worker hears both on
// /api/inbox/stream with the same token.
export async function POST(request: Request) {
  if (!isStannyWorker(request)) return new Response(null, { status: 401 })
  const body = z
    .object({ channel_id: z.uuid(), message_id: z.uuid().optional() })
    .safeParse(await request.json().catch(() => null))
  if (!body.success)
    return Response.json({ error: "channel_id is required" }, { status: 400 })
  const { channel_id, message_id } = body.data
  try {
    if (!message_id)
      return Response.json(await startStannyDmSession(channel_id))
    const made = await startStannyChannelSession(channel_id, message_id)
    if (made.limited)
      return Response.json(
        { error: "hourly question limit reached; told the member" },
        { status: 429 }
      )
    return Response.json({
      token: made.token,
      expires_at: made.expires_at,
      member: made.member,
    })
  } catch (error) {
    if (error instanceof Refusal)
      return Response.json({ error: error.message }, { status: 403 })
    throw error
  }
}
