import { authenticate } from "@/lib/api-key-http"
import {
  EVENT_ACTIONS,
  eventsAfter,
  latestEventId,
} from "@/lib/actions/inbox-events"
import { onChange } from "@/lib/actions/changes"
import { getSession } from "@/lib/auth/session"

// Server-sent events: the signed-in member's inbox events (lib/actions/
// inbox-events.ts), each with its id, for an agent that runs all the time.
// A reconnect with Last-Event-ID (header, or ?last_event_id=) gets what it
// missed in the last 7 days; without it the stream starts at now. Signed in
// on the web, or with an API key that has the inbox app; a key is checked
// again every minute and the stream ends when it no longer holds.
const KEY_RECHECK_MS = 60_000
const KEY_RECHECK_TIMEOUT_MS = 10_000

export async function GET(request: Request) {
  let userId: string
  let recheck: (() => Promise<boolean>) | null = null
  const session = await getSession()
  if (session) userId = session.user.id
  else {
    if (!request.headers.get("authorization"))
      return new Response(null, { status: 401 })
    const holder = await authenticate(request)
    if (holder instanceof Response) return holder
    if (!holder.apps.has("inbox"))
      return Response.json(
        { error: "this key is not allowed into inbox (收件匣)" },
        { status: 403 }
      )
    userId = holder.userId
    recheck = () =>
      Promise.race([
        authenticate(request, { touch: false }).then(
          (h) => !(h instanceof Response)
        ),
        new Promise<boolean>((done) =>
          setTimeout(() => done(false), KEY_RECHECK_TIMEOUT_MS)
        ),
      ]).catch(() => false)
  }

  const given =
    request.headers.get("last-event-id") ??
    new URL(request.url).searchParams.get("last_event_id")
  const resume = given && /^\d{1,18}$/.test(given) ? Number(given) : null

  const encoder = new TextEncoder()
  let closed = false
  let stop = () => {}
  const stream = new ReadableStream({
    async start(controller) {
      const close = () => {
        closed = true
        stop()
        try {
          controller.close()
        } catch {}
      }
      request.signal.addEventListener("abort", close)
      const send = (text: string) => {
        try {
          controller.enqueue(encoder.encode(text))
        } catch {
          stop()
        }
      }
      send("retry: 3000\n\n")
      // Listening starts before the first read, so an event written in
      // between is read by the pull that the change triggers.
      let last = 0
      let ready = false
      let pulling: Promise<void> = Promise.resolve()
      const pull = () => {
        pulling = pulling.then(async () => {
          for (;;) {
            if (closed) return
            const events = await eventsAfter(userId, last)
            for (const event of events) {
              last = event.id
              send(
                `id: ${event.id}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`
              )
            }
            if (events.length < 100) return
          }
        })
        pulling = pulling.catch(() => close())
      }
      const off = await onChange((action) => {
        if (ready && EVENT_ACTIONS.has(action)) pull()
      })
      const ping = setInterval(() => send(": ping\n\n"), 25_000)
      const check = recheck
        ? setInterval(() => {
            void recheck!().then((ok) => ok || close())
          }, KEY_RECHECK_MS)
        : undefined
      stop = () => {
        clearInterval(ping)
        clearInterval(check)
        off()
      }
      if (closed || request.signal.aborted) return close()
      last = resume ?? (await latestEventId(userId))
      ready = true
      pull()
    },
    cancel() {
      closed = true
      stop()
    },
  })
  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream",
      "cache-control": "no-cache, no-transform",
      "x-accel-buffering": "no",
    },
  })
}
