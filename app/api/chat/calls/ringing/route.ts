import { endCall, getCallToken, listCalls } from "@/lib/actions/calls"
import { getChannel } from "@/lib/actions/chat"
import { errorMessage, runAction } from "@/lib/actions/define"
import { getSession } from "@/lib/auth/session"

// What a ringing page asks and says (components/incoming-call.tsx). Not
// server actions: Next runs those one at a time, behind every refresh the
// page has going, and a phone kept ringing for seconds after it was
// answered elsewhere (issue 526).

export type Ringing = {
  id: string
  channelId: string
  from: string
  /** The name behind a nickname. */
  note?: string
}

async function webActor() {
  const session = await getSession()
  return session && { userId: session.user.id, via: "web" as const }
}

/** Direct-message calls ringing for the signed-in member now, with who is
 * calling. */
export async function GET() {
  const actor = await webActor()
  if (!actor) return Response.json({ error: "請先登入" }, { status: 401 })
  const { calls } = await runAction(listCalls, actor, {}).catch(() => ({
    calls: [],
  }))
  const ringing: Ringing[] = await Promise.all(
    calls
      .filter((c) => c.rings)
      .map(async (c) => {
        const channel = await runAction(getChannel, actor, {
          channel_id: c.channel_id,
        }).catch(() => null)
        return {
          id: c.id,
          channelId: c.channel_id,
          from: c.started_by?.display_name || channel?.name || "",
          note: c.started_by?.note ?? undefined,
        }
      })
  )
  return Response.json(ringing, { headers: { "cache-control": "no-store" } })
}

/** Answers or declines a call at the press, so the member's other devices
 * stop ringing. After an answer the page asks for its own token and says
 * what went wrong, if anything did. */
export async function POST(request: Request) {
  // JSON only: a page of another site cannot send that without asking
  // first, and is refused then.
  if (!request.headers.get("content-type")?.startsWith("application/json"))
    return Response.json({ error: "JSON only" }, { status: 415 })
  const actor = await webActor()
  if (!actor) return Response.json({ error: "請先登入" }, { status: 401 })
  const { call_id, answer } = (await request.json().catch(() => ({}))) as {
    call_id?: string
    answer?: boolean
  }
  try {
    const input = { call_id: String(call_id) }
    if (answer) await runAction(getCallToken, actor, input)
    else await runAction(endCall, actor, input)
    return Response.json({})
  } catch (error) {
    return Response.json({ error: errorMessage(error) }, { status: 400 })
  }
}
