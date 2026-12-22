import { listChannels } from "@/lib/actions/chat"
import { runAction } from "@/lib/actions/define"
import { getSession } from "@/lib/auth/session"

/** The conversations of the signed-in member, for the chat window over
 * another page. Not a server action: Next runs those one at a time, behind
 * every refresh the page has going. */
export async function GET() {
  const session = await getSession()
  if (!session) return Response.json({ error: "請先登入" }, { status: 401 })
  const { channels } = await runAction(
    listChannels,
    { userId: session.user.id, via: "web" },
    {}
  )
  return Response.json(channels, { headers: { "cache-control": "no-store" } })
}
