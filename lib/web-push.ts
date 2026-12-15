import { sendNotification } from "web-push"

// Web push (issue 518) through the browsers' push services (Apple, Google,
// Mozilla), signed with the portal's VAPID key. Push is off until all three
// variables are set: the settings page then offers no button.
// VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY come from
// `bunx web-push generate-vapid-keys`; VAPID_SUBJECT is a mailto: Apple
// accepts.

const env = () => ({
  publicKey: process.env.VAPID_PUBLIC_KEY ?? "",
  privateKey: process.env.VAPID_PRIVATE_KEY ?? "",
  subject: process.env.VAPID_SUBJECT ?? "",
})

export const pushConfigured = () => {
  const { publicKey, privateKey, subject } = env()
  return !!(publicKey && privateKey && subject)
}

/** The key a browser subscribes with, or null while push is off. */
export const pushPublicKey = () => (pushConfigured() ? env().publicKey : null)

// The browsers' push services: the portal posts only to these, so a member
// cannot point the sender at another host (an inside address, say). From
// https://github.com/pushpad/known-push-services (staging hosts left out).
const pushHosts = [
  "fcm.googleapis.com",
  "android.googleapis.com",
  "updates.push.services.mozilla.com",
]
const pushHostSuffixes = [".push.apple.com", ".notify.windows.com"]

/** Whether a subscription endpoint is an https URL on a known push service. */
export function pushEndpointAllowed(endpoint: string) {
  let url: URL
  try {
    url = new URL(endpoint)
  } catch {
    return false
  }
  if (url.protocol !== "https:" || url.port || url.username || url.password)
    return false
  const host = url.hostname.toLowerCase()
  return (
    pushHosts.includes(host) ||
    pushHostSuffixes.some(
      (suffix) => host.endsWith(suffix) && host.length > suffix.length
    )
  )
}

export type PushTarget = { endpoint: string; p256dh: string; auth: string }

/** What the service worker shows. badge is the unread count for the app
 * icon; url opens when the notification is tapped. */
export type PushPayload = {
  title: string
  body: string
  url: string
  tag: string
  badge?: number
}

/** Sends one push. gone: the browser dropped the subscription (404, 410),
 * so the caller deletes it; failed: anything else, kept for the next push. */
export async function sendPush(
  target: PushTarget,
  payload: PushPayload
): Promise<"sent" | "gone" | { failed: string }> {
  const { publicKey, privateKey, subject } = env()
  if (!pushEndpointAllowed(target.endpoint)) return "gone"
  try {
    await sendNotification(
      {
        endpoint: target.endpoint,
        keys: { p256dh: target.p256dh, auth: target.auth },
      },
      JSON.stringify(payload),
      {
        vapidDetails: { subject, publicKey, privateKey },
        // A notification older than a day helps nobody.
        TTL: 86_400,
        urgency: "high",
        timeout: 10_000,
      }
    )
    return "sent"
  } catch (error) {
    const status = (error as { statusCode?: number }).statusCode
    if (status === 404 || status === 410) return "gone"
    return { failed: status ? `HTTP ${status}` : String(error).slice(0, 200) }
  }
}
