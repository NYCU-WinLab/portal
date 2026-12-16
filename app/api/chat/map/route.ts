import { z } from "zod"

import { getMapPlace } from "@/lib/actions/chat-maps"
import { errorMessage, runAction } from "@/lib/actions/define"
import { noStore } from "@/lib/api-key-http"
import { getSession } from "@/lib/auth/session"
import { Refusal } from "@/lib/refusal"

// GET /api/chat/map?link=: the place behind a short map link, for the card
// under a message. Not a server action: those run one at a time, so a slow
// answer from Google would hold up a reaction, and no browser caches them.
export async function GET(request: Request) {
  const session = await getSession()
  if (!session)
    return Response.json(
      { error: "請先登入" },
      { status: 401, headers: noStore }
    )
  try {
    const result = await runAction(
      getMapPlace,
      { userId: session.user.id, via: "web" },
      { url: new URL(request.url).searchParams.get("link") ?? "" }
    )
    // A share link keeps pointing at the same place.
    return Response.json(result, {
      headers: { "cache-control": "private, max-age=86400" },
    })
  } catch (error) {
    const refused = error instanceof Refusal || error instanceof z.ZodError
    if (!refused) console.error(error)
    return Response.json(
      { error: refused ? errorMessage(error) : "查不到這個地點" },
      { status: refused ? 400 : 502, headers: noStore }
    )
  }
}
