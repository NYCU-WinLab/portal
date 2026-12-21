import { jwtVerify, SignJWT } from "jose"

// What Portal and the file service say to each other, signed with a key
// only they hold. Portal decides who may do what and puts the answer in a
// ticket; the service does what the ticket says and nothing else. A receipt
// goes the other way: the service tells Portal an upload is complete.

/** An object's name in storage. Portal makes it; never a member's input. */
export const OBJECT_ID = /^[0-9a-f]{32}$/

export type Ticket =
  /** Create, continue and ask about one upload of exactly size bytes. */
  | { op: "upload"; id: string; size: number }
  /** Read one object, saved by the browser as name. */
  | { op: "download"; id: string; name: string }
  | { op: "delete"; id: string }
  | { op: "receipt"; id: string; size: number; sha256: string }
  /** Keep exactly this list of every file beside them. Its id names nothing. */
  | { op: "manifest"; id: string; size: number; sha256: string }
  /** The network drive asks Portal one question, the body that hashes so.
   * Its id names nothing either. */
  | { op: "drive"; id: string; size: number; sha256: string }

export type Op = Ticket["op"]

/** Seconds each one lives. An upload ticket is renewed while the upload
 * runs, which is when Portal checks the permission again. A download ticket
 * is in the URL, so the browser needs a little longer to act on it. */
export const TTL: Record<Op, number> = {
  upload: 60,
  download: 300,
  delete: 60,
  receipt: 60,
  manifest: 60,
  drive: 60,
}

/** Receipts and drive questions go to Portal and everything else to the
 * service, so neither takes the other's. */
const audience = (op: Op) =>
  op === "receipt" || op === "drive" ? "portal" : "files"

export type Keys = { kid: string; secret: Uint8Array }[]

/** FILES_KEYS: "kid:base64" pairs, comma separated. The first signs, all
 * verify, so a key is rotated by adding the new one in front and removing
 * the old one later. No key or a short one is an error, never "unsigned". */
export function parseKeys(value: string | undefined): Keys {
  const keys = (value ?? "")
    .split(",")
    .map((pair) => pair.trim())
    .filter(Boolean)
    .map((pair) => {
      const at = pair.indexOf(":")
      const kid = pair.slice(0, at)
      const secret = Buffer.from(pair.slice(at + 1), "base64")
      if (at < 1 || secret.length < 32)
        throw new Error("FILES_KEYS: each key is <kid>:<base64 of 32+ bytes>")
      return { kid, secret: new Uint8Array(secret) }
    })
  if (!keys.length) throw new Error("FILES_KEYS is not set")
  if (new Set(keys.map((k) => k.kid)).size !== keys.length)
    throw new Error("FILES_KEYS: two keys share a kid")
  return keys
}

export function signTicket(keys: Keys, ticket: Ticket, ttl = TTL[ticket.op]) {
  const now = Math.floor(Date.now() / 1000)
  return new SignJWT({ ...ticket })
    .setProtectedHeader({ alg: "HS256", kid: keys[0].kid })
    .setAudience(audience(ticket.op))
    .setIssuedAt(now)
    .setExpirationTime(now + ttl)
    .sign(keys[0].secret)
}

const isSize = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) >= 0

/** The ticket, when it is genuine, unexpired and for this operation;
 * otherwise null, with no reason given. */
export async function readTicket<O extends Op>(
  keys: Keys,
  token: string | null | undefined,
  op: O
): Promise<Extract<Ticket, { op: O }> | null> {
  if (!token) return null
  try {
    const { payload } = await jwtVerify(
      token,
      ({ kid }) => {
        const key = keys.find((k) => k.kid === kid)
        if (!key) throw new Error("unknown key")
        return key.secret
      },
      {
        algorithms: ["HS256"],
        audience: audience(op),
        requiredClaims: ["exp", "iat"],
      }
    )
    if (payload.op !== op) return null
    if (typeof payload.id !== "string" || !OBJECT_ID.test(payload.id))
      return null
    if (op !== "download" && op !== "delete" && !isSize(payload.size))
      return null
    if (op === "download" && typeof payload.name !== "string") return null
    const hashed = op === "receipt" || op === "manifest" || op === "drive"
    if (hashed && !/^[0-9a-f]{64}$/.test(String(payload.sha256))) return null
    return payload as unknown as Extract<Ticket, { op: O }>
  } catch {
    return null
  }
}
