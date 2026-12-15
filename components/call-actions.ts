"use server"

import { endCall, getCallToken, listCalls } from "@/lib/actions/calls"
import { getChannel } from "@/lib/actions/chat"
import { errorMessage, runAction } from "@/lib/actions/define"
import { getSession } from "@/lib/auth/session"

/** Direct-message calls ringing for the signed-in member now, with who is
 * calling. Empty signed out or when the read fails. */
export async function readRinging() {
  const session = await getSession()
  if (!session) return []
  const actor = { userId: session.user.id, via: "web" as const }
  const { calls } = await runAction(listCalls, actor, {}).catch(() => ({
    calls: [],
  }))
  return Promise.all(
    calls
      .filter((c) => c.rings)
      .map(async (c) => {
        const channel = await runAction(getChannel, actor, {
          channel_id: c.channel_id,
        }).catch(() => null)
        return {
          id: c.id,
          channelId: c.channel_id,
          from: c.started_by?.display_name || channel?.name || "",
          note: c.started_by?.note ?? undefined,
        }
      })
  )
}

/** Answers a call at the press, so the member's other devices stop ringing
 * while this page still opens it. The page asks for its own token and says
 * what went wrong, if anything did. */
export async function answerCall(call_id: string) {
  const session = await getSession()
  if (!session) return
  await runAction(
    getCallToken,
    { userId: session.user.id, via: "web" },
    { call_id }
  ).catch(() => {})
}

/** Declines a call ringing for the signed-in member. */
export async function declineCall(call_id: string) {
  const session = await getSession()
  if (!session) return { error: "請先登入" }
  try {
    await runAction(
      endCall,
      { userId: session.user.id, via: "web" },
      { call_id }
    )
    return {}
  } catch (error) {
    return { error: errorMessage(error) }
  }
}
