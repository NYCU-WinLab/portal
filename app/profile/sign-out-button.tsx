"use client"

import * as React from "react"
import { useRouter } from "next/navigation"

import { Button } from "@/components/ui/button"
import { dropPushDevice } from "@/app/push-actions"
import { authClient } from "@/lib/auth/client"
import { wipe } from "@/lib/offline"
import { pushSubscription } from "@/lib/push-subscription"

// This browser stops getting the member's pushes before the session ends.
async function dropPush() {
  const sub = await pushSubscription()
  if (!sub) return
  await dropPushDevice(sub.endpoint)
  await sub.unsubscribe()
}

// Ends the portal session and then Keycloak's, so the next visit asks for
// the lab account again instead of signing straight back in.
export function SignOutButton() {
  const router = useRouter()
  const [pending, setPending] = React.useState(false)
  return (
    <Button
      variant="outline"
      disabled={pending}
      onClick={async () => {
        setPending(true)
        await dropPush().catch(() => {})
        await wipe().catch(() => {})
        await navigator.clearAppBadge?.().catch(() => {})
        // Better Auth sends the browser on to Keycloak's logout, which comes
        // back to "/" (registered as a post-logout redirect for portal-dev).
        const { data } = await authClient.signOut({ callbackURL: "/" })
        // No Keycloak logout URL came back: the session is gone, go home.
        if (!data?.redirect) router.push("/")
      }}
    >
      {pending ? "登出中…" : "登出"}
    </Button>
  )
}
