import { redirect } from "next/navigation"

import { openDm } from "@/lib/actions/chat"
import { runAction } from "@/lib/actions/define"
import { requireActor } from "@/lib/auth/session"

// A member's dm with Stanny (issue 596) is listed before it exists; the
// first visit opens it through open_dm, then goes to it.
export async function GET() {
  const actor = await requireActor("/chat/stanny")
  const { channel_id } = await runAction(openDm, actor, { with: "stanny" })
  redirect(`/chat/${channel_id}`)
}
