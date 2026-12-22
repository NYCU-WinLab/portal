import { createPublicKey, type KeyObject } from "node:crypto"

import type { Key, Subkey } from "openpgp"

import { Refusal } from "@/lib/refusal"
import { refuseKeyText } from "@/lib/ssh-key-text"
import {
  blobString,
  keyFromBlob,
  type ParsedKey,
  readKeyLine,
} from "@/lib/ssh-keys"

// Every form a member's public key comes in, read into the one form the
// portal keeps (type and blob, lib/ssh-keys.ts): OpenSSH lines, an armored
// OpenPGP key, PEM, and the SSH2 file PuTTYgen saves (RFC 4716).
//
// OpenPGP goes through openpgp.js, not a parser of our own. Reading the key
// material takes 100 lines, but whether a subkey may still be used rests on
// checking its binding signature, its revocations and which of several
// signatures counts, and a mistake there lets a revoked key log in. It is
// loaded only when a member pastes a PGP key, and only on the server.

export type ReadKey = ParsedKey & {
  /** From OpenPGP: the day the key or its subkey runs out, null for never.
   * Undefined for a form that cannot say. */
  expiresAt?: Date | null
}

export type ReadKeys = {
  keys: ReadKey[]
  /** One PGP key holds several valid authentication keys, newest first: the
   * member says which. */
  choose: boolean
}

/** Keys in one paste. */
export const MAX_READ_KEYS = 20
const MAX_SUBKEYS = 100

/** Every public key in the text. Throws a Refusal, naming the line when
 * there are several, if any part of it is not one. */
export async function readPublicKeys(text: string): Promise<ReadKeys> {
  const refused = refuseKeyText(text)
  if (refused) throw new Refusal(refused)
  const keys = new Map<string, ReadKey>()
  let choose = false
  const parts = split(text)
  for (const part of parts) {
    try {
      const read = part.label
        ? await readBlock(part.label, part.text)
        : [readKeyLine(part.text)]
      if (part.label?.startsWith("PGP") && read.length > 1) choose = true
      for (const key of read)
        if (!keys.has(key.fingerprint)) keys.set(key.fingerprint, key)
    } catch (error) {
      if (!(error instanceof Refusal) || parts.length === 1) throw error
      throw new Refusal(`第 ${part.line} 行：${error.message}`)
    }
  }
  if (keys.size === 0) throw new Refusal("請貼上公鑰")
  if (keys.size > MAX_READ_KEYS && !choose)
    throw new Refusal(`一次最多 ${MAX_READ_KEYS} 把金鑰`)
  return { keys: [...keys.values()], choose }
}

type Part = { line: number; text: string; label?: string }

const BEGIN = /^-{4,5} ?BEGIN ([A-Z0-9 ]+?) ?-{4,5}$/

/** The text as armored blocks and single lines; blank lines and # comments
 * between them are left out. */
function split(text: string): Part[] {
  const parts: Part[] = []
  let block: (Part & { lines: string[] }) | undefined
  text.split(/\r\n|\r|\n/).forEach((raw, index) => {
    const line = raw.trim()
    if (block) {
      block.lines.push(line)
      if (new RegExp(`^-{4,5} ?END ${block.label} ?-{4,5}$`).test(line)) {
        parts.push({ ...block, text: block.lines.join("\n") })
        block = undefined
      }
      return
    }
    const label = BEGIN.exec(line)?.[1]
    if (label) block = { line: index + 1, label, text: "", lines: [line] }
    else if (line && !line.startsWith("#"))
      parts.push({ line: index + 1, text: line })
  })
  if (block)
    throw new Refusal(
      `內容不完整，請從 BEGIN 那行複製到「END ${block.label}」那行`
    )
  return parts
}

async function readBlock(label: string, text: string): Promise<ReadKey[]> {
  switch (label) {
    case "PGP PUBLIC KEY BLOCK":
      return readPgp(text)
    case "SSH2 PUBLIC KEY":
      return [readSsh2(text)]
    case "PUBLIC KEY":
    case "RSA PUBLIC KEY":
      return [readPem(text)]
    case "CERTIFICATE":
      throw new Refusal(
        "這是 X.509 憑證，不是公鑰。執行 openssl x509 -in <檔案> -noout -pubkey，貼上它印出的公鑰"
      )
    default:
      throw new Refusal(`這是 ${label.slice(0, 40)}，不是公鑰`)
  }
}

/** RFC 4716: headers, one of them the comment, then the blob in base64. */
function readSsh2(text: string): ReadKey {
  const lines = text.split("\n").slice(1, -1)
  let comment = ""
  while (lines[0]?.includes(":")) {
    let header = lines.shift()!
    while (header.endsWith("\\") && lines.length > 0)
      header = header.slice(0, -1) + lines.shift()
    const value = /^comment:\s*(.*)$/i.exec(header)?.[1]
    if (value !== undefined) comment = value.replace(/^"(.*)"$/, "$1")
  }
  return keyFromBlob(base64(lines.join("")), comment)
}

function base64(text: string) {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(text))
    throw new Refusal("這把公鑰不完整，請重新複製整段內容")
  return Buffer.from(text, "base64")
}

/** A positive number as a blob stores it: no leading zeros, and one zero
 * byte when the first bit would read as a minus sign. */
function mpint(value: Uint8Array) {
  let start = 0
  while (start < value.length && value[start] === 0) start++
  const bytes = Buffer.from(value.subarray(start))
  return blobString(
    bytes[0] >= 0x80 ? Buffer.concat([Buffer.from([0]), bytes]) : bytes
  )
}

const rsa = (e: Uint8Array, n: Uint8Array) =>
  Buffer.concat([blobString("ssh-rsa"), mpint(e), mpint(n)])
const ed25519 = (point: Uint8Array) =>
  Buffer.concat([blobString("ssh-ed25519"), blobString(point)])
const ecdsa = (curve: string, point: Uint8Array) =>
  Buffer.concat([
    blobString(`ecdsa-sha2-${curve}`),
    blobString(curve),
    blobString(point),
  ])

const UNSUPPORTED =
  "SSH 不收這種金鑰，請用 Ed25519、RSA 或 NIST 曲線(P-256、P-384、P-521)"

const jwkCurves: Record<string, string> = {
  "P-256": "nistp256",
  "P-384": "nistp384",
  "P-521": "nistp521",
}

/** PKCS#8 (BEGIN PUBLIC KEY) and PKCS#1 (BEGIN RSA PUBLIC KEY). */
function readPem(text: string): ReadKey {
  let key: KeyObject
  try {
    key = createPublicKey(text)
  } catch {
    throw new Refusal("這把 PEM 公鑰讀不出來，請重新複製整段內容")
  }
  if (key.asymmetricKeyType === "dsa")
    throw new Refusal(
      "DSA 金鑰太弱，OpenSSH 已經不收。執行 ssh-keygen -t ed25519 做一把新的"
    )
  if (!["rsa", "ec", "ed25519"].includes(key.asymmetricKeyType ?? ""))
    throw new Refusal(UNSUPPORTED)
  let jwk
  try {
    jwk = key.export({ format: "jwk" })
  } catch {
    // A curve with no JWK name, such as brainpool.
    throw new Refusal(UNSUPPORTED)
  }
  const field = (value?: string) => Buffer.from(value ?? "", "base64url")
  if (jwk.kty === "RSA") return keyFromBlob(rsa(field(jwk.e), field(jwk.n)))
  if (jwk.crv === "Ed25519") return keyFromBlob(ed25519(field(jwk.x)))
  const curve = jwkCurves[jwk.crv ?? ""]
  if (!curve) throw new Refusal(UNSUPPORTED)
  return keyFromBlob(
    ecdsa(curve, Buffer.concat([Buffer.from([4]), field(jwk.x), field(jwk.y)]))
  )
}

/** The authentication flag of a key's self-signature (RFC 9580, 5.2.3.29). */
const AUTHENTICATE = 0x20

type KeyPacket = Key["keyPacket"] | Subkey["keyPacket"]
type Signature = { keyFlags: Uint8Array | null; created: Date | null }
const authenticates = (signature?: Signature) =>
  ((signature?.keyFlags?.[0] ?? 0) & AUTHENTICATE) !== 0
const newest = (signatures: Signature[]) =>
  [...signatures].sort(
    (a, b) => (b.created?.getTime() ?? 0) - (a.created?.getTime() ?? 0)
  )[0]

const day = (date: Date) =>
  date.toLocaleDateString("zh-TW", { timeZone: "Asia/Taipei" })

/** The keys of an armored OpenPGP block that can log in, newest first, as
 * `gpg --export-ssh-key` picks them: the primary key or a subkey marked for
 * authentication, correctly signed, not revoked and not run out. */
async function readPgp(text: string): Promise<ReadKey[]> {
  const pgp = await import("openpgp")
  let certificates: Key[]
  try {
    certificates = await pgp.readKeys({ armoredKeys: text })
  } catch {
    throw new Refusal(
      "這把 PGP 公鑰讀不出來，可能沒有複製完整。執行 gpg --armor --export <信箱>，貼上全部內容"
    )
  }
  const now = new Date()
  const read: { key: ReadKey; created: Date }[] = []
  let refusal: Refusal | undefined
  for (const certificate of certificates) {
    try {
      read.push(...(await readCertificate(certificate, now, pgp.enums)))
    } catch (error) {
      if (!(error instanceof Refusal)) throw error
      refusal ??= error
    }
  }
  if (read.length === 0) throw refusal ?? new Refusal("這段內容裡沒有 PGP 公鑰")
  return read
    .sort((a, b) => b.created.getTime() - a.created.getTime())
    .map(({ key }) => key)
}

async function readCertificate(
  certificate: Key,
  now: Date,
  enums: typeof import("openpgp").enums
) {
  if (certificate.isPrivate())
    throw new Refusal(
      "這是 PGP 私鑰，請不要傳給任何人。執行 gpg --armor --export <信箱>，貼上它印出的公鑰"
    )
  const id = certificate.getFingerprint().toUpperCase()
  if (certificate.subkeys.length > MAX_SUBKEYS)
    throw new Refusal(`這把 PGP 金鑰的子金鑰超過 ${MAX_SUBKEYS} 把`)
  if (await certificate.isRevoked(undefined, undefined, now))
    throw new Refusal("這把 PGP 金鑰已經撤銷，不能用來登入")
  const primaryEnds = await certificate.getExpirationTime()
  if (primaryEnds instanceof Date && primaryEnds <= now)
    throw new Refusal(
      `這把 PGP 金鑰在 ${day(primaryEnds)} 過期了。執行 gpg --quick-set-expire ${id} 1y，再重新匯出貼上`
    )
  try {
    await certificate.verifyPrimaryKey(now)
  } catch {
    throw new Refusal("這把 PGP 金鑰的自我簽章不對，請重新匯出")
  }

  const read: { key: ReadKey; created: Date }[] = []
  let refusal: Refusal | undefined
  const take = (packet: KeyPacket, ends: Date | number | null) => {
    const limits = [ends, primaryEnds].filter((at) => at instanceof Date)
    try {
      read.push({
        key: {
          ...keyFromBlob(
            packetBlob(packet, enums),
            // The comment gpg --export-ssh-key writes.
            `openpgp:0x${packet.getKeyID().toHex().slice(-8).toUpperCase()}`
          ),
          expiresAt: limits.length
            ? new Date(Math.min(...limits.map((at) => at.getTime())))
            : null,
        },
        created: packet.created,
      })
    } catch (error) {
      if (!(error instanceof Refusal)) throw error
      refusal ??= error
    }
  }

  const { selfCertification } = await certificate.getPrimaryUser(now)
  if (authenticates(selfCertification)) take(certificate.keyPacket, primaryEnds)
  for (const subkey of certificate.subkeys) {
    // Only a subkey some signature marks for logging in is checked, so 100
    // encryption subkeys cost nothing.
    if (!subkey.bindingSignatures.some(authenticates)) continue
    try {
      if (authenticates(await subkey.verify(now)))
        take(subkey.keyPacket, await subkey.getExpirationTime(now))
    } catch {
      if (!authenticates(newest(subkey.bindingSignatures))) continue
      const ends = await subkey.getExpirationTime(now)
      const part = subkey.getFingerprint().toUpperCase()
      refusal ??= new Refusal(
        subkey.revocationSignatures.length > 0
          ? "這把 PGP 金鑰的驗證子金鑰已經撤銷，不能用來登入"
          : ends instanceof Date && ends <= now
            ? `這把 PGP 金鑰的驗證子金鑰在 ${day(ends)} 過期了。執行 gpg --quick-set-expire ${id} 1y ${part}，再重新匯出貼上`
            : "這把 PGP 金鑰的驗證子金鑰簽章不對，請重新匯出"
      )
    }
  }
  if (read.length > 0) return read
  throw (
    refusal ??
    new Refusal(
      `這把 PGP 金鑰沒有驗證(authentication)用的子金鑰，不能登入 SSH。執行 gpg --quick-add-key ${id} ed25519 auth 加一把，再重新匯出貼上`
    )
  )
}

/** The key material of an OpenPGP packet as an SSH key blob. */
function packetBlob(packet: KeyPacket, enums: typeof import("openpgp").enums) {
  const algorithm = packet.algorithm as number
  const params = packet.publicParams as {
    n: Uint8Array
    e: Uint8Array
    A: Uint8Array
    Q: Uint8Array
    oid: { getName(): string }
  }
  switch (algorithm) {
    case enums.publicKey.rsaEncryptSign:
    case enums.publicKey.rsaSign:
      return rsa(params.e, params.n)
    case enums.publicKey.ed25519:
      return ed25519(params.A)
    case enums.publicKey.eddsaLegacy:
      // The older form writes 0x40 before the 32 bytes of the point.
      return ed25519(params.Q.subarray(1))
    case enums.publicKey.ecdsa: {
      const curve = /^nistP(256|384|521)$/i.exec(params.oid.getName())?.[1]
      if (curve) return ecdsa(`nistp${curve}`, params.Q)
      throw new Refusal(UNSUPPORTED)
    }
    case enums.publicKey.dsa:
      throw new Refusal(
        "DSA 金鑰太弱，OpenSSH 已經不收。執行 gpg --quick-add-key <指紋> ed25519 auth 加一把"
      )
    default:
      throw new Refusal(UNSUPPORTED)
  }
}
