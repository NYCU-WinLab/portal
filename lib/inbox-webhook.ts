// Inbox webhooks, without the database: which addresses the portal posts
// to, the secret each member's webhook is signed with, the signature, and
// one delivery. The portal posts to an address a member typed, so it only
// goes to public https hosts: the name may not be an address or a local
// name, and every address it resolves to is checked at connect time (the
// same lookup the connection uses, so a second answer cannot slip through).

import { createHmac, hkdfSync } from "node:crypto"
import { lookup as dnsLookup, type LookupAddress } from "node:dns"
import { request } from "node:https"
import { BlockList, isIP } from "node:net"

export const WEBHOOK_TIMEOUT_MS = 5_000

const LOCAL_NAMES =
  /(^|\.)(localhost|local|internal|lan|home|corp|svc|cluster\.local)$/i

/** Why url cannot be a webhook, or null when it can. */
export function webhookUrlProblem(url: string): string | null {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return "網址格式不對"
  }
  if (parsed.protocol !== "https:") return "只收 https 網址"
  if (parsed.username || parsed.password) return "網址不能帶帳號密碼"
  const host = parsed.hostname.replace(/^\[|\]$/g, "")
  if (isIP(host)) return "請用網域名稱，不要用 IP"
  if (!host.includes(".") || LOCAL_NAMES.test(host)) return "只收公開網域的網址"
  if (url.length > 500) return "網址太長"
  return null
}

const blocked = new BlockList()
for (const [net, bits] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["224.0.0.0", 3],
] as const)
  blocked.addSubnet(net, bits, "ipv4")
for (const [net, bits] of [
  ["::", 127],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
  ["64:ff9b::", 96],
] as const)
  blocked.addSubnet(net, bits, "ipv6")

/** Whether address is one the portal must not post to. */
export function privateAddress(address: string) {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)?.[1]
  if (mapped) return blocked.check(mapped, "ipv4")
  const family = isIP(address)
  if (!family) return true
  return blocked.check(address, family === 4 ? "ipv4" : "ipv6")
}

class BlockedAddress extends Error {}

// The connection's own lookup: refuses the host when any answer is private.
function publicLookup(
  hostname: string,
  options: object,
  callback: (
    error: NodeJS.ErrnoException | null,
    address: string | LookupAddress[],
    family?: number
  ) => void
) {
  dnsLookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error, "")
    const list = addresses as LookupAddress[]
    if (!list.length || list.some((a) => privateAddress(a.address)))
      return callback(new BlockedAddress("private address"), "")
    if ((options as { all?: boolean }).all) return callback(null, list)
    callback(null, list[0].address, list[0].family)
  })
}

function secretKey() {
  const secret = process.env.BETTER_AUTH_SECRET
  if (!secret) throw new Error("BETTER_AUTH_SECRET is not set")
  return Buffer.from(hkdfSync("sha256", secret, "", "portal-inbox-webhook", 32))
}

/** The signing secret of a member's webhook; a new version is a new secret. */
export const webhookSecret = (userId: string, version: number) =>
  "whsec_" +
  createHmac("sha256", secretKey())
    .update(`${userId}:${version}`)
    .digest("base64url")

/** v1=<hex HMAC-SHA256 of "<timestamp>.<body>">. */
export const signature = (secret: string, timestamp: number, body: string) =>
  "v1=" +
  createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex")

/** Tests only (never set in production): INBOX_WEBHOOK_TEST_INSECURE=1
 * lets the sender post to a private address with an untrusted certificate,
 * so a receiver on the test machine can check real deliveries. */
export const testInsecure = () =>
  process.env.INBOX_WEBHOOK_TEST_INSECURE === "1"

export type Delivery = { ok: true } | { ok: false; error: string }

/** Posts one event. The error is a short class (timeout, HTTP 500), never
 * what the other side said. Redirects are failures. */
export function deliver(
  url: string,
  event: { id: number; type: string; body: string },
  secret: string,
  {
    now = Date.now(),
    insecure = false,
  }: { now?: number; insecure?: boolean } = {}
): Promise<Delivery> {
  const timestamp = Math.floor(now / 1000)
  return new Promise((resolve) => {
    let done = false
    const finish = (result: Delivery) => {
      if (done) return
      done = true
      resolve(result)
    }
    const req = request(
      url,
      {
        method: "POST",
        ...(insecure
          ? { rejectUnauthorized: false }
          : { lookup: publicLookup as never }),
        timeout: WEBHOOK_TIMEOUT_MS,
        headers: {
          "content-type": "application/json",
          "user-agent": "WinLab-Portal-Webhook/1",
          "x-portal-event": event.type,
          "x-portal-event-id": String(event.id),
          "x-portal-timestamp": String(timestamp),
          "x-portal-signature": signature(secret, timestamp, event.body),
        },
      },
      (res) => {
        res.resume()
        const status = res.statusCode ?? 0
        finish(
          status >= 200 && status < 300
            ? { ok: true }
            : { ok: false, error: `HTTP ${status}` }
        )
      }
    )
    req.on("timeout", () => {
      req.destroy()
      finish({ ok: false, error: "逾時" })
    })
    req.on("error", (error) => {
      const code = (error as NodeJS.ErrnoException).code ?? ""
      finish({
        ok: false,
        error:
          error instanceof BlockedAddress
            ? "網址指向內部位址"
            : code === "ENOTFOUND"
              ? "找不到主機"
              : /CERT|SSL|TLS/i.test(code + error.message)
                ? "TLS 錯誤"
                : code === "ECONNREFUSED"
                  ? "連線被拒"
                  : "連線失敗",
      })
    })
    req.end(event.body)
  })
}
