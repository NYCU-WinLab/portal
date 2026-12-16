import { cookies } from "next/headers"
import { redirect } from "next/navigation"

import { linkCloud } from "@/lib/actions/cloud"
import { Refusal, runAction } from "@/lib/actions/define"
import { getSession } from "@/lib/auth/session"
import { sameKey } from "@/lib/calendar-crypto"
import { stateCookie } from "@/lib/nextcloud"

// Nextcloud sends the member back here. The state must match the cookie
// set by /cloud/connect for the same signed-in member, or nothing is
// linked.

export async function GET(request: Request) {
  const session = await getSession()
  if (!session) redirect("/sign-in?next=/cloud")
  const jar = await cookies()
  const cookie = stateCookie()
  const [state, userId] = (jar.get(cookie.name)?.value ?? "").split(".")
  jar.delete({ name: cookie.name, path: "/" })
  const params = new URL(request.url).searchParams
  const code = params.get("code")
  const given = params.get("state") ?? ""
  if (!state || userId !== session.user.id || !sameKey(given, state))
    redirect("/cloud/nextcloud?error=state")
  if (!code) redirect("/cloud/nextcloud?error=denied")
  let failure: "account" | "failed" | null = null
  try {
    await runAction(
      linkCloud,
      { userId: session.user.id, via: "web" },
      { code }
    )
  } catch (error) {
    failure = error instanceof Refusal ? "account" : "failed"
  }
  redirect(failure ? `/cloud/nextcloud?error=${failure}` : "/cloud/nextcloud")
}
