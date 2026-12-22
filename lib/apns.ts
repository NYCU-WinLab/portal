import { connect, constants, type ClientHttp2Session } from "node:http2"

import { importPKCS8, SignJWT } from "jose"

// Apple Push Notification service for the lab's iOS app (NYCU-WinLab/ios),
// with a token-based key (.p8). Off until all four variables are set.
// APNS_KEY is the .p8 file in base64; APNS_KEY_ID and APNS_TEAM_ID name it;
// APNS_TOPIC is the app's bundle id. A device says which server it belongs
// to (sandbox for builds from Xcode, production for TestFlight and the App
// Store); a VoIP or widget push goes to the topic with its own suffix.

const env = () => ({
  key: process.env.APNS_KEY ?? "",
  keyId: process.env.APNS_KEY_ID ?? "",
  teamId: process.env.APNS_TEAM_ID ?? "",
  topic: process.env.APNS_TOPIC ?? "",
})

export const apnsConfigured = () => {
  const { key, keyId, teamId, topic } = env()
  return !!(key && keyId && teamId && topic)
}

export type ApnsServer = "sandbox" | "production"
const hosts: Record<ApnsServer, string> = {
  sandbox: "https://api.sandbox.push.apple.com",
  production: "https://api.push.apple.com",
}

// Apple wants one token per key reused for 20 to 60 minutes: a new one per
// push is refused (TooManyProviderTokenUpdates).
let signed: { jwt: string; at: number } | null = null
async function providerToken() {
  if (signed && Date.now() - signed.at < 40 * 60_000) return signed.jwt
  const { key, keyId, teamId } = env()
  const pem = Buffer.from(key, "base64").toString("utf8")
  const jwt = await new SignJWT({})
    .setProtectedHeader({ alg: "ES256", kid: keyId })
    .setIssuer(teamId)
    .setIssuedAt()
    .sign(await importPKCS8(pem, "ES256"))
  signed = { jwt, at: Date.now() }
  return jwt
}

// One HTTP/2 connection per server, kept open as Apple asks.
const sessions = new Map<ApnsServer, ClientHttp2Session>()
function session(server: ApnsServer) {
  const open = sessions.get(server)
  if (open && !open.closed && !open.destroyed) return open
  const created = connect(hosts[server])
  created.on("error", () => sessions.delete(server))
  created.on("close", () => sessions.delete(server))
  created.unref()
  sessions.set(server, created)
  return created
}

export type ApnsPush = {
  token: string
  server: ApnsServer
  /** alert: a notification shown to the member; voip: an incoming call;
   * widgets: WidgetKit reloads the app's widgets (issue 827). */
  type: "alert" | "voip" | "widgets"
  payload: Record<string, unknown>
  /** Notifications with one id replace each other (apns-collapse-id). */
  collapseId?: string
  /** 10 sends at once (the default); 5 lets the phone pick its time, which
   * Apple asks for a push that needs no action, such as a badge. */
  priority?: 5 | 10
}

const topicSuffix = {
  alert: "",
  voip: ".voip",
  widgets: ".push-type.widgets",
} as const

/** The apns-* headers of one push. */
export function apnsHeaders(push: ApnsPush, now = Date.now()) {
  const headers: Record<string, string> = {
    "apns-topic": env().topic + topicSuffix[push.type],
    "apns-push-type": push.type,
    "apns-priority": String(push.priority ?? 10),
    // A call nobody answers within a minute is over; a message keeps a day.
    "apns-expiration": String(
      Math.floor(now / 1000) + (push.type === "voip" ? 60 : 86_400)
    ),
  }
  if (push.collapseId)
    headers["apns-collapse-id"] = push.collapseId.slice(0, 64)
  return headers
}

/** Sends one push. gone: Apple dropped the token (410, BadDeviceToken, or a
 * token of the other server), so the caller deletes it; failed: anything
 * else, kept for the next push. */
export async function sendApns(
  push: ApnsPush
): Promise<"sent" | "gone" | { failed: string }> {
  if (!/^[0-9a-f]{64,200}$/.test(push.token)) return "gone"
  const headers: Record<string, string> = {
    [constants.HTTP2_HEADER_METHOD]: "POST",
    [constants.HTTP2_HEADER_PATH]: `/3/device/${push.token}`,
    authorization: `bearer ${await providerToken()}`,
    ...apnsHeaders(push),
  }
  try {
    const { status, body } = await new Promise<{
      status: number
      body: string
    }>((resolve, reject) => {
      const request = session(push.server).request(headers)
      let status = 0
      let body = ""
      request.setEncoding("utf8")
      request.setTimeout(10_000, () => request.close(constants.NGHTTP2_CANCEL))
      request.on("response", (h) => (status = Number(h[":status"])))
      request.on("data", (chunk) => (body += chunk))
      request.on("end", () => resolve({ status, body }))
      request.on("error", reject)
      request.on("close", () => status || reject(new Error("closed")))
      request.end(JSON.stringify(push.payload))
    })
    if (status === 200) return "sent"
    const reason = (() => {
      try {
        return String(JSON.parse(body).reason ?? "")
      } catch {
        return ""
      }
    })()
    if (
      status === 410 ||
      reason === "BadDeviceToken" ||
      reason === "DeviceTokenNotForTopic"
    )
      return "gone"
    return { failed: `HTTP ${status} ${reason}`.trim() }
  } catch (error) {
    sessions.get(push.server)?.destroy()
    sessions.delete(push.server)
    return { failed: String(error).slice(0, 200) }
  }
}
