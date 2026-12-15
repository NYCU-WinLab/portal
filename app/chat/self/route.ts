import { redirect } from "next/navigation"

import { openDm } from "@/lib/actions/chat"
import { runAction } from "@/lib/actions/define"
import { requireActor } from "@/lib/auth/session"

// A member's dm with themselves (issue 635) is listed before it exists; the
// first visit opens it through open_dm, then goes to it.
export async function GET() {
  const actor = await requireActor("/chat/self")
  const { channel_id } = await runAction(openDm, actor, {
    with: actor.userId,
  })
  redirect(`/chat/${channel_id}`)
}
