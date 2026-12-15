import { z } from "zod"

import { sendChatMessage } from "@/lib/actions/chat"
import { errorMessage, runAction } from "@/lib/actions/define"
import { noStore, readInput } from "@/lib/api-key-http"
import { getSession } from "@/lib/auth/session"
import { Refusal } from "@/lib/refusal"

// POST /api/chat/send: the chat pages' send. A server action's id changes
// with every build, so a page opened before a deploy could not send any
// more (issue 519); this address stays. lib/chat/send.ts calls it.
export async function POST(request: Request) {
  const session = await getSession()
  if (!session)
    return Response.json(
      { error: "請先登入" },
      { status: 401, headers: noStore }
    )
  const body = await readInput(request)
  if (body instanceof Response) return body
  try {
    const result = await runAction(
      sendChatMessage,
      { userId: session.user.id, via: "web" },
      body.input
    )
    return Response.json(result, { headers: noStore })
  } catch (error) {
    const refused = error instanceof Refusal || error instanceof z.ZodError
    if (!refused) console.error(error)
    return Response.json(
      { error: refused ? errorMessage(error) : "伺服器出錯" },
      { status: refused ? 400 : 500, headers: noStore }
    )
  }
}
