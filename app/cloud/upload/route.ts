import {
  cancelFileUpload,
  renewFileUpload,
  startFileUpload,
} from "@/lib/actions/files"
import {
  type Action,
  errorMessage,
  Refusal,
  runAction,
} from "@/lib/actions/define"
import { getSession } from "@/lib/auth/session"

// What the page asks about its uploads. A route and not server actions: an
// upload outlives a deploy, and the new build does not know the actions of
// the page that started it.

const ops: Record<string, Action> = {
  start: startFileUpload,
  renew: renewFileUpload,
  cancel: cancelFileUpload,
}

export async function POST(request: Request) {
  const session = await getSession()
  if (!session) return Response.json({ error: "請重新登入" }, { status: 401 })
  const { op, ...input } = await request.json().catch(() => ({}))
  if (!Object.hasOwn(ops, op)) return new Response(null, { status: 400 })
  try {
    const result = await runAction(
      ops[op],
      { userId: session.user.id, via: "web" },
      input
    )
    return Response.json(result, { headers: { "cache-control": "no-store" } })
  } catch (error) {
    return Response.json(
      { error: errorMessage(error) },
      { status: error instanceof Refusal ? 400 : 500 }
    )
  }
}
