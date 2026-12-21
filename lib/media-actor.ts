import type { Actor } from "@/lib/actions/define"
import { authenticate } from "@/lib/api-key-http"
import { getSession } from "@/lib/auth/session"

/** Who a picture route (a photo, a bento menu) serves, and who may stream a
 * chat file to /api/chat/upload: the member signed in on the website, or
 * the member on their own phone with a token from the lab's app, which
 * draws the same cards (issue 783) and shares files into chat (issue 812).
 * An API key, an agent key or a /developers application goes through an
 * action instead, so any other bearer is refused here. */
export async function mediaActor(request: Request): Promise<Actor | Response> {
  const session = await getSession()
  if (session) return { userId: session.user.id, via: "web" }
  if (!request.headers.get("authorization"))
    return Response.json(
      { error: "請先登入" },
      { status: 401, headers: { "cache-control": "no-store" } }
    )
  const holder = await authenticate(request)
  if (holder instanceof Response) return holder
  if (!holder.app)
    return Response.json(
      { error: "only the lab's app may use a token here" },
      { status: 403, headers: { "cache-control": "no-store" } }
    )
  return { userId: holder.userId, via: "app", session: holder.session }
}
