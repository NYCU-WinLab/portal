"use server"

import { runAction } from "@/lib/actions/define"
import { listPushDevices, removePushDevice } from "@/lib/actions/push"
import { getSession } from "@/lib/auth/session"

// The service worker's two questions to the server, from every page.

/** Whether this browser's push subscription is the signed-in member's. */
export async function ownsPushDevice(endpoint: string) {
  const session = await getSession()
  if (!session) return false
  const { devices } = await runAction(
    listPushDevices,
    { userId: session.user.id, via: "web" },
    {}
  )
  return devices.some((d) => d.endpoint === endpoint)
}

/** Before signing out: this browser stops getting the member's pushes. */
export async function dropPushDevice(endpoint: string) {
  const session = await getSession()
  if (!session) return
  await runAction(
    removePushDevice,
    { userId: session.user.id, via: "web" },
    { endpoint }
  ).catch(() => {})
}
