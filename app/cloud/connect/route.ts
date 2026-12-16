import { cookies } from "next/headers"
import { redirect } from "next/navigation"

import { getSession } from "@/lib/auth/session"
import {
  authorizeUrl,
  newState,
  nextcloudConfigured,
  stateCookie,
} from "@/lib/nextcloud"

// Starts linking Nextcloud: keeps the state in a short-lived cookie bound
// to the member, then sends them to Nextcloud's consent page.

export async function GET() {
  const session = await getSession()
  if (!session) redirect("/sign-in?next=/cloud")
  if (!nextcloudConfigured()) redirect("/cloud/nextcloud?error=not-configured")
  const state = newState()
  const cookie = stateCookie()
  ;(await cookies()).set(
    cookie.name,
    `${state}.${session.user.id}`,
    cookie.options
  )
  redirect(authorizeUrl(state))
}
