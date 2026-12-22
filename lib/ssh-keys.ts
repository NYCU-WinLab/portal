import { createHash } from "node:crypto"

import { Refusal } from "@/lib/refusal"

// SSH public keys as a member pastes them, or as a Git host serves them at
// /<username>.keys. Only the key type and its base64 blob are kept: a
// pasted comment becomes the label, and anything before the type (the
// options an authorized_keys line may carry) makes the line no key at all,
// so nothing a member types reaches a machine's authorized_keys but a key.

export const keyTypes = [
  "ssh-ed25519",
  "ssh-rsa",
  "ecdsa-sha2-nistp256",
  "ecdsa-sha2-nistp384",
  "ecdsa-sha2-nistp521",
  "sk-ssh-ed25519@openssh.com",
  "sk-ecdsa-sha2-nistp256@openssh.com",
] as const

export type ParsedKey = {
  type: string
  blob: string
  /** As `ssh-keygen -lf` prints it: SHA256: and unpadded base64. */
  fingerprint: string
  /** What followed the key on its line, if anything. */
  comment: string
}

/** The smallest RSA key taken, in bits. sshd's built-in floor is 1024, but
 * a host under RHEL's default crypto policy refuses anything under 2048. */
export const MIN_RSA_BITS = 2048
/** OpenSSH reads no RSA key larger than this. */
const MAX_RSA_BITS = 16384

const INCOMPLETE = "這把公鑰不完整，請重新複製整段內容"

/** Reads the length-prefixed strings an SSH key blob is made of. */
function blobReader(bytes: Buffer) {
  let at = 0
  return {
    string() {
      if (at + 4 > bytes.length) throw new Refusal(INCOMPLETE)
      const end = at + 4 + bytes.readUInt32BE(at)
      if (end > bytes.length) throw new Refusal(INCOMPLETE)
      const value = bytes.subarray(at + 4, end)
      at = end
      return value
    },
    done: () => at === bytes.length,
  }
}

/** One length-prefixed string, as key blobs store it. */
export function blobString(value: Uint8Array | string) {
  const bytes = Buffer.from(value as Uint8Array)
  const length = Buffer.alloc(4)
  length.writeUInt32BE(bytes.length)
  return Buffer.concat([length, bytes])
}

const pointBytes: Record<string, number> = {
  nistp256: 65,
  nistp384: 97,
  nistp521: 133,
}

/** Refuses a type no machine of ours takes, saying what it is. */
function checkType(type: string) {
  if ((keyTypes as readonly string[]).includes(type)) return
  if (/-cert-v0\d@openssh\.com$/.test(type))
    throw new Refusal(
      "這是 SSH 憑證，不是公鑰，不用貼上。自己登入到「憑證」分頁設定，agent 登入到聊天的 agent 設定打開 SSH"
    )
  if (type === "ssh-dss")
    throw new Refusal(
      "DSA 金鑰太弱，OpenSSH 已經不收。執行 ssh-keygen -t ed25519 做一把新的"
    )
  throw new Refusal("不支援這種金鑰，請用 Ed25519、RSA 或 NIST 曲線的 ECDSA")
}

/** The key in an SSH key blob, every field checked: what is kept is a key
 * and nothing after it. Throws a Refusal that says what is wrong. */
export function keyFromBlob(bytes: Buffer, comment = ""): ParsedKey {
  const read = blobReader(bytes)
  const type = read.string().toString("latin1")
  checkType(type)
  const expect = (ok: boolean) => {
    if (!ok) throw new Refusal(INCOMPLETE)
  }
  if (type === "ssh-rsa") {
    const [e, n] = [read.string(), read.string()]
    // Both are positive: the first bit of a number is its sign.
    expect(e.length > 0 && e[0] < 0x80 && n.length > 0 && n[0] < 0x80)
    const hex = n.toString("hex").replace(/^0+/, "")
    const bits = hex
      ? hex.length * 4 - Math.clz32(parseInt(hex[0], 16)) + 28
      : 0
    if (bits < MIN_RSA_BITS)
      throw new Refusal(
        `這把 RSA 金鑰只有 ${bits} 位元，至少要 ${MIN_RSA_BITS}。執行 ssh-keygen -t ed25519 做一把新的`
      )
    if (bits > MAX_RSA_BITS)
      throw new Refusal(`RSA 金鑰最多 ${MAX_RSA_BITS} 位元`)
  } else {
    const curve = /nistp\d+/.exec(type)?.[0]
    if (curve) {
      expect(read.string().toString("latin1") === curve)
      const point = read.string()
      expect(point.length === pointBytes[curve] && point[0] === 4)
    } else expect(read.string().length === 32)
    // A hardware key also names the application it was made for.
    if (type.startsWith("sk-")) expect(read.string().length > 0)
  }
  expect(read.done())
  return {
    type,
    blob: bytes.toString("base64"),
    fingerprint: `SHA256:${createHash("sha256").update(bytes).digest("base64").replace(/=+$/, "")}`,
    comment,
  }
}

const looksLikeType = /^(ssh-|ecdsa-sha2-|sk-(ssh|ecdsa)-|rsa-sha2-)\S+$/

/** One public key line, or null when it is not one. */
export function parsePublicKey(line: string): ParsedKey | null {
  try {
    return readKeyLine(line)
  } catch (error) {
    if (error instanceof Refusal) return null
    throw error
  }
}

/** One public key line. Throws a Refusal that says why it is not one. */
export function readKeyLine(line: string): ParsedKey {
  const [type, blob, ...rest] = line.trim().split(/\s+/)
  if (!looksLikeType.test(type)) {
    // Never taken with the options cut off: whoever wrote from= or command=
    // meant to limit the key.
    if (/(^|\s)(ssh-|ecdsa-sha2-|sk-ssh-|sk-ecdsa-)\S+\s+AAAA/.test(line))
      throw new Refusal(
        "公鑰前面有其他設定(例如 from=、command=)，portal 不收這些設定。只貼從 ssh- 或 ecdsa- 開始的部分"
      )
    throw new Refusal(
      "這不是公鑰。可以貼 .pub 檔、PGP 公鑰、PEM 公鑰或 PuTTY 的 SSH2 公鑰"
    )
  }
  checkType(type)
  if (!blob || !/^[A-Za-z0-9+/]+={0,2}$/.test(blob))
    throw new Refusal(INCOMPLETE)
  const key = keyFromBlob(Buffer.from(blob, "base64"), rest.join(" "))
  // A blob that names another type is not this key.
  if (key.type !== type) throw new Refusal(INCOMPLETE)
  return key
}

/** The hosts a member may import their keys from. Fixed here, so the
 * portal never fetches an address a member chose. */
export const keyHosts = {
  github: { label: "GitHub", origin: "https://github.com" },
  gitlab: { label: "GitLab", origin: "https://gitlab.com" },
  "winlab-gitlab": {
    label: "WinLab GitLab",
    origin: "https://gitlab.winlab.tw",
  },
} as const

export type KeyHost = keyof typeof keyHosts
export const keyHostIds = Object.keys(keyHosts) as [KeyHost, ...KeyHost[]]

export const hostUsername = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/

const MAX_HOSTED_BYTES = 64 * 1024

/** The public keys a host lists for one of its accounts, and how many of its
 * lines the portal does not take (a DSA or short RSA key).
 *
 * Only /<username>.keys, never GitHub's /<username>.gpg: whoever pushes to
 * GitHub over SSH with a PGP key has already added it there as an SSH key,
 * so .keys lists it. .gpg lists the keys that sign commits, mostly with no
 * authentication subkey. */
export async function hostedKeys(
  host: KeyHost,
  username: string
): Promise<{ keys: ParsedKey[]; refused: number }> {
  const { label, origin } = keyHosts[host]
  const response = await fetch(
    `${origin}/${encodeURIComponent(username)}.keys`,
    {
      // A private GitLab account answers with a redirect to its sign-in
      // page: that is no key list.
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    }
  ).catch(() => null)
  if (response?.status === 404)
    throw new Error(`${label} 沒有 ${username} 這個帳號`)
  if (!response?.ok) throw new Error(`讀不到 ${label} 的公鑰`)
  const text = (await response.text()).slice(0, MAX_HOSTED_BYTES)
  const keys: ParsedKey[] = []
  let refused = 0
  for (const line of text.split("\n")) {
    if (!line.trim()) continue
    const key = parsePublicKey(line)
    if (key) keys.push(key)
    else refused++
  }
  return { keys, refused }
}
