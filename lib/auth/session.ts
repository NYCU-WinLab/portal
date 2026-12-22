import { headers } from "next/headers"
import { cache } from "react"
import { redirect } from "next/navigation"

import type { Actor } from "@/lib/actions/define"
import { renewSshCas } from "@/lib/actions/ssh-cas"
import { auth } from "@/lib/auth"

/** The signed-in member's session, or null. Reads cookies, so server only.
 * Once per request: the page and its shell both ask. A session is the member
 * at their browser, which is what keeps their own SSH CA from expiring. */
export const getSession = cache(async () => {
  const session = await auth.api.getSession({ headers: await headers() })
  if (session) await renewSshCas(session.user.id)
  return session
})

/** The member a page acts as; sends anyone signed out to /sign-in. */
export async function requireActor(next = "/"): Promise<Actor> {
  const session = await getSession()
  if (!session) redirect(`/sign-in?next=${encodeURIComponent(next)}`)
  return { userId: session.user.id, via: "web" }
}
