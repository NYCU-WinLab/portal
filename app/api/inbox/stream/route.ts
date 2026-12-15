import { authenticate } from "@/lib/api-key-http"
import {
  type EventReader,
  eventsAfter,
  isEventChange,
  latestEventId,
} from "@/lib/actions/inbox-events"
import { onChange } from "@/lib/actions/changes"
import {
  eventForStannyWorker,
  isStannyWorker,
} from "@/lib/actions/stanny-chat"
import { stannyAgentId } from "@/lib/actions/stanny-open"
import { getSession } from "@/lib/auth/session"

// Server-sent events: the signed-in member's inbox events (lib/actions/
// inbox-events.ts), each with its id, for an agent that runs all the time.
// A reconnect with Last-Event-ID (header, or ?last_event_id=) gets what it
// missed in the last 7 days; without it the stream starts at now. Signed in
// on the web, or with an API key that has the inbox app; a key is checked
// again every minute and the stream ends when it no longer holds. Chat
// events (chat.*) come only with ?chat=1, so the listeners of before chat
// are not flooded, and a member's key needs the chat app for them. An agent key reads its agent's own events:
// chat events of its channels, and notices (owner.*, agent.*: issue 515)
// of what concerns its owner or itself; never its owner's own events.
const KEY_RECHECK_MS = 60_000
const KEY_RECHECK_TIMEOUT_MS = 10_000

export async function GET(request: Request) {
  let reader: EventReader
  let chat = new URL(request.url).searchParams.get("chat") === "1"
  let recheck: (() => Promise<boolean>) | null = null
  const session = await getSession()
  const stanny =
    !session && isStannyWorker(request) ? await stannyAgentId() : null
  if (session) reader = session.user.id
  else if (stanny) {
    // The text Stanny's worker (issue 596): the Stanny agent's own events,
    // the dms members opened with it.
    reader = { agentId: stanny }
    chat = true
  } else {
    if (!request.headers.get("authorization"))
      return new Response(null, { status: 401 })
    const holder = await authenticate(request, { agents: true })
    if (holder instanceof Response) return holder
    if (holder.agent === "account") {
      reader = { agentId: holder.agentId! }
      chat = true
    } else if (!holder.apps.has("inbox"))
      return Response.json(
        { error: "this key is not allowed into inbox (收件匣)" },
        { status: 403 }
      )
    else if (chat && !holder.apps.has("chat"))
      return Response.json(
        { error: "this key is not allowed into chat (聊天); drop ?chat=1" },
        { status: 403 }
      )
    else reader = holder.userId
    const member = holder.agent !== "account"
    // The key must still hold the apps it came in with, not only exist.
    recheck = () =>
      Promise.race([
        authenticate(request, { touch: false, agents: true }).then(
          (h) =>
            !(h instanceof Response) &&
            (!member || (h.apps.has("inbox") && (!chat || h.apps.has("chat"))))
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
            const events = await eventsAfter(reader, last, 100, { chat })
            for (const event of events) {
              last = event.id
              send(
                `id: ${event.id}\nevent: ${event.type}\ndata: ${JSON.stringify(stanny ? eventForStannyWorker(event) : event)}\n\n`
              )
            }
            if (events.length < 100) return
          }
        })
        pulling = pulling.catch(() => close())
      }
      const off = await onChange((action) => {
        if (ready && isEventChange(action)) pull()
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
      last = resume ?? (await latestEventId(reader))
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
