import { ZodError } from "zod"

import { readConversation } from "@/app/chat/conversation"
import { Refusal } from "@/lib/actions/define"
import { getSession } from "@/lib/auth/session"

/** One conversation for the chat window over another page, as its own page
 * shows it. ?m=<seq> is a message to show in its place. */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await getSession()
  if (!session) return Response.json({ error: "請先登入" }, { status: 401 })
  const { id } = await params
  const m = new URL(request.url).searchParams.get("m") ?? ""
  try {
    const { shown } = await readConversation(
      { userId: session.user.id, via: "web" },
      id,
      { hit: /^\d{1,15}$/.test(m) ? Number(m) : undefined }
    )
    return Response.json(shown, { headers: { "cache-control": "no-store" } })
  } catch (error) {
    // Not in it, or no such id: the same answer either way.
    if (error instanceof Refusal || error instanceof ZodError)
      return Response.json({ error: "找不到這個對話" }, { status: 404 })
    throw error
  }
}
