"use server"

import { errorMessage, runAction } from "@/lib/actions/define"
import { startStannySession } from "@/lib/actions/stanny"
import { requireActor } from "@/lib/auth/session"

// The page opens one Stanny session per visit; reloading opens a new one
// and revokes the last.
export async function startStannyAction(): Promise<
  { url: string; token: string } | { error: string }
> {
  const actor = await requireActor("/stanny")
  try {
    return await runAction(startStannySession, actor, {})
  } catch (error) {
    return { error: errorMessage(error) }
  }
}
