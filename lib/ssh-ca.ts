import { cidr } from "@/lib/cidr"
import { Refusal } from "@/lib/refusal"
import { LAB_USER_CA } from "@/lib/ssh-certificate-lines"
import { type ParsedKey, parsePublicKey } from "@/lib/ssh-keys"

// A member's own SSH CA (issue 838): what may be registered, and the one
// authorized_keys line it becomes. Everything a member types that reaches
// that line goes through principal() and source(), when it is registered
// and again when the line is written.

export const CA_DAYS = 90
export const MAX_PRINCIPALS = 5
export const MAX_SOURCES = 10

// The widest network a CA may be used from. A /16 is one campus and a /48
// one site's IPv6 (RFC 6177): enough for whoever cannot name one address,
// while a wider one names machines the member has nothing to do with, and a
// stolen CA would work from them too.
const WIDEST = { v4: 16, v6: 48 }

/** No comma, quote, space, backslash or wildcard: a principal cannot end the
 * option it stands in or become two. No colon either, so none can be named
 * like an agent's (agent:) or a service's (svc:). */
const PRINCIPAL = /^[A-Za-z0-9][A-Za-z0-9._@-]{0,63}$/

export function readPrincipal(text: string): string {
  if (/^(agent|svc):/i.test(text))
    throw new Refusal(`principal 不能用 agent: 或 svc: 開頭：「${text}」`)
  if (!PRINCIPAL.test(text))
    throw new Refusal(
      `principal「${text}」只能用英數字和 . _ @ -，最多 64 個字元`
    )
  return text
}

function narrow(network: string) {
  const [address, prefix] = network.split("/")
  return Number(prefix) >= (address.includes(":") ? WIDEST.v6 : WIDEST.v4)
}

export function readSource(text: string): string {
  const network = cidr(text)
  if (!network)
    throw new Refusal(
      `「${text}」不是位址或網段，例如 203.0.113.7 或 203.0.113.0/24`
    )
  if (!narrow(network))
    throw new Refusal(
      `「${text}」範圍太大，IPv4 最大 /${WIDEST.v4}，IPv6 最大 /${WIDEST.v6}`
    )
  return network
}

const plain = (name: string) =>
  name.toLowerCase().split("@")[0].replace(/[._-]/g, "")

/** Whether a principal reads as this account in a machine's log: case,
 * separators and an @domain aside. */
export const looksLike = (principal: string, username: string) =>
  plain(principal) === plain(username)

/** The fields of a key blob, or null unless they fill it exactly. */
function fields(blob: string): Buffer[] | null {
  const bytes = Buffer.from(blob, "base64")
  const parts: Buffer[] = []
  let at = 0
  while (at < bytes.length) {
    if (at + 4 > bytes.length) return null
    const end = at + 4 + bytes.readUInt32BE(at)
    if (end > bytes.length) return null
    parts.push(bytes.subarray(at + 4, end))
    at = end
  }
  return parts
}

const POINT: Record<string, number> = {
  nistp256: 65,
  nistp384: 97,
  nistp521: 133,
}

/** Whether the blob is the whole key sshd would read, with nothing after
 * it: a variant of a registered key would otherwise pass as a new one. */
function complete(key: ParsedKey): boolean {
  const parts = fields(key.blob)
  if (!parts) return false
  const [, a, b, c] = parts
  const point = (curve: Buffer, value: Buffer) =>
    key.type.includes(`-${curve.toString("latin1")}`) &&
    value.length === POINT[curve.toString("latin1")] &&
    value[0] === 4
  switch (key.type) {
    case "ssh-ed25519":
      return parts.length === 2 && a.length === 32
    case "sk-ssh-ed25519@openssh.com":
      return parts.length === 3 && a.length === 32
    case "sk-ecdsa-sha2-nistp256@openssh.com":
      return parts.length === 4 && point(a, b) && c.length > 0
    case "ssh-rsa": {
      if (parts.length !== 3) return false
      // Positive and without padding, as ssh-keygen writes them.
      const tidy = (n: Buffer) =>
        n.length > 0 && n[0] < 0x80 && !(n[0] === 0 && !(n[1] >= 0x80))
      const bytes = b[0] === 0 ? b.length - 1 : b.length
      return tidy(a) && tidy(b) && bytes >= 256 && bytes <= 1024
    }
    default:
      return parts.length === 3 && point(a, b)
  }
}

/** The CA's public key: one .pub line. */
export function readCaKey(text: string): ParsedKey {
  const line = text.trim()
  if (line.includes("PRIVATE KEY"))
    throw new Refusal("這是私鑰，請貼上 CA 的 .pub 檔內容")
  if (/^\S+-cert-v01@openssh\.com\s/.test(line))
    throw new Refusal("這是憑證，請貼上簽它的 CA 公鑰(.pub 檔)")
  if (/[\r\n]/.test(line)) throw new Refusal("一次只能登記 1 把 CA 公鑰")
  const key = parsePublicKey(line)
  if (!key) throw new Refusal("這不是 SSH 公鑰，請貼上 CA 的 .pub 檔整行內容")
  if (!complete(key))
    throw new Refusal("這把 CA 公鑰不完整，或是 RSA 不在 2048 到 8192 位元")
  if (key.fingerprint === parsePublicKey(LAB_USER_CA)?.fingerprint)
    throw new Refusal("這是實驗室 CA，不能登記成自己的")
  return key
}

export type MemberCa = {
  username: string
  type: string
  blob: string
  principals: string[]
  sourceAddresses: string[]
}

/** The line that admits certificates of one member's CA. Checked again
 * here, whatever the database holds: anything off, or no source address,
 * gives no line at all, because a line without from= is open to everywhere
 * and one bad row must not stop the list. */
export function memberCaLine(ca: MemberCa): string | null {
  const key = parsePublicKey(`${ca.type} ${ca.blob}`)
  if (
    !key ||
    !ca.principals.length ||
    ca.principals.length > MAX_PRINCIPALS ||
    !ca.principals.every((name) => PRINCIPAL.test(name)) ||
    !ca.sourceAddresses.length ||
    ca.sourceAddresses.length > MAX_SOURCES ||
    !ca.sourceAddresses.every((one) => cidr(one) === one && narrow(one)) ||
    !PRINCIPAL.test(ca.username)
  )
    return null
  return `cert-authority,principals="${ca.principals.join(",")}",from="${ca.sourceAddresses.join(",")}" ${key.type} ${key.blob} member-ca:${ca.username}`
}
