import { applyCallEvent } from "@/lib/actions/call-cards"
import { receiveCallWebhook } from "@/lib/livekit"
import { emitErrorLog } from "@/lib/otel"

// LiveKit's webhooks about chat calls (rooms call_<id>), passed on by meet
// with LiveKit's own signature: LiveKit has one webhook URL, meet's. The
// signature is checked with the same LiveKit key, so nobody else can move
// a call's card.
export const runtime = "nodejs"

export async function POST(request: Request) {
  const authorization = request.headers.get("authorization")
  if (!authorization) return new Response(null, { status: 401 })
  let event
  try {
    event = await receiveCallWebhook(await request.text(), authorization)
  } catch {
    return new Response(null, { status: 401 })
  }
  try {
    await applyCallEvent(event)
  } catch (error) {
    emitErrorLog(error, { step: "call webhook", event: event.event })
    return new Response(null, { status: 500 })
  }
  return new Response(null, { status: 204 })
}
