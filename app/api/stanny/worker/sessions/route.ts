import { z } from "zod"

import { Refusal } from "@/lib/actions/define"
import { isStannyWorker, startStannyDmSession } from "@/lib/actions/stanny-chat"

// POST with "Authorization: Bearer <STANNY_WORKER_TOKEN>" and
// {"channel_id": "<a member's dm with Stanny>"}: a short session for that
// member, bound to that dm (issue 596). The worker hears the dm on
// /api/inbox/stream with the same token.
export async function POST(request: Request) {
  if (!isStannyWorker(request)) return new Response(null, { status: 401 })
  const body = z
    .object({ channel_id: z.uuid() })
    .safeParse(await request.json().catch(() => null))
  if (!body.success)
    return Response.json({ error: "channel_id is required" }, { status: 400 })
  try {
    return Response.json(await startStannyDmSession(body.data.channel_id))
  } catch (error) {
    if (error instanceof Refusal)
      return Response.json({ error: error.message }, { status: 403 })
    throw error
  }
}
