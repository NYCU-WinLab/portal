import { describe, expect, test } from "bun:test"
import { randomBytes } from "node:crypto"

import {
  looksLike,
  memberCaLine,
  readCaKey,
  readPrincipal,
  readSource,
} from "@/lib/ssh-ca"
import { LAB_USER_CA } from "@/lib/ssh-certificate-lines"

const str = (value: string | Buffer) => {
  const bytes = Buffer.from(value)
  const size = Buffer.alloc(4)
  size.writeUInt32BE(bytes.length)
  return Buffer.concat([size, bytes])
}
const ed25519 = (...more: Buffer[]) =>
  Buffer.concat([str("ssh-ed25519"), str(randomBytes(32)), ...more]).toString(
    "base64"
  )
const rsa = (bytes: number, pad = Buffer.from([0])) =>
  Buffer.concat([
    str("ssh-rsa"),
    str(Buffer.from([1, 0, 1])),
    str(Buffer.concat([pad, Buffer.alloc(bytes, 0xff)])),
  ]).toString("base64")

const ca = {
  username: "alice",
  type: "ssh-ed25519",
  blob: ed25519(),
  principals: ["lab-winlab"],
  sourceAddresses: ["203.0.113.0/24"],
}

// What may stand on the line, and nothing else.
const LINE =
  /^cert-authority,principals="[A-Za-z0-9._@,-]+",from="[0-9a-f.:/,]+" [a-z0-9@.-]+ [A-Za-z0-9+/=]+ member-ca:[a-z0-9._-]+$/

const breakouts = [
  "",
  " ",
  "a,b",
  'a"',
  'a",command="id',
  "a\\",
  "a b",
  "a\nssh-ed25519 AAAA",
  "a\r",
  "a\0",
  "*",
  "a?",
  "!a",
  "-a",
  "ａ",
  "a\u202e",
  "x".repeat(65),
]

describe("memberCaLine", () => {
  test("carries the principals and the addresses", () => {
    expect(memberCaLine(ca)).toBe(
      `cert-authority,principals="lab-winlab",from="203.0.113.0/24" ssh-ed25519 ${ca.blob} member-ca:alice`
    )
    const many = memberCaLine({
      ...ca,
      principals: ["a", "b@c"],
      sourceAddresses: ["203.0.113.7/32", "2001:db8::/48"],
    })
    expect(many).toMatch(LINE)
    expect(many).toContain('from="203.0.113.7/32,2001:db8::/48"')
  })

  test("never a line without from=, or without a principal", () => {
    expect(memberCaLine({ ...ca, sourceAddresses: [] })).toBeNull()
    expect(memberCaLine({ ...ca, principals: [] })).toBeNull()
  })

  test("gives no line for a stored value that could break out", () => {
    for (const bad of breakouts) {
      expect(memberCaLine({ ...ca, principals: ["ok", bad] })).toBeNull()
      expect(
        memberCaLine({ ...ca, sourceAddresses: ["203.0.113.0/24", bad] })
      ).toBeNull()
      expect(memberCaLine({ ...ca, username: bad })).toBeNull()
      expect(memberCaLine({ ...ca, blob: `${ca.blob} ${bad}x` })).toMatch(LINE)
    }
    for (const wide of ["0.0.0.0/0", "::/0", "203.0.113.7"])
      expect(memberCaLine({ ...ca, sourceAddresses: [wide] })).toBeNull()
    expect(memberCaLine({ ...ca, type: 'ssh-ed25519"' })).toBeNull()
  })
})

describe("what a member types", () => {
  test("principals", () => {
    for (const ok of ["lab-winlab", "a", "A.b_c@d-1"])
      expect(readPrincipal(ok)).toBe(ok)
    for (const bad of [...breakouts, "agent:kilo", "AGENT:x", "svc:b09", "a:b"])
      expect(() => readPrincipal(bad)).toThrow()
  })

  test("source addresses, no wider than a /16 or a /48", () => {
    expect(readSource("203.0.113.0/24")).toBe("203.0.113.0/24")
    expect(readSource("203.0.113.7")).toBe("203.0.113.7/32")
    expect(readSource("10.1.0.0/16")).toBe("10.1.0.0/16")
    expect(readSource("2001:DB8::/48")).toBe("2001:db8::/48")
    for (const bad of [
      ...breakouts,
      "0.0.0.0/0",
      "::/0",
      "10.0.0.0/8",
      "10.0.0.0/15",
      "2001:db8::/47",
      "203.0.113.7/24",
      "!203.0.113.7",
      "203.0.113.*",
      "example.com",
      "::ffff:203.0.113.7",
    ])
      expect(() => readSource(bad)).toThrow()
  })

  test("another member's account, however it is written", () => {
    for (const name of ["bob.lin", "BOB-LIN", "boblin", "bob_lin@winlab.tw"])
      expect(looksLike(name, "bob.lin")).toBe(true)
    expect(looksLike("lab-winlab", "winlab")).toBe(false)
  })

  test("a CA key, whole and nothing else", () => {
    const key = readCaKey(`ssh-ed25519 ${ca.blob} my ca", command="id"\n`)
    expect(key.blob).toBe(ca.blob)
    expect(readCaKey(`ssh-rsa ${rsa(256)}`).type).toBe("ssh-rsa")
    for (const bad of [
      "",
      ["-----BEGIN OPENSSH", "PRIVATE KEY-----"].join(" "),
      `ssh-ed25519-cert-v01@openssh.com ${ca.blob} x`,
      `cert-authority ssh-ed25519 ${ca.blob}`,
      `ssh-ed25519 ${ca.blob}\nssh-ed25519 ${ed25519()}`,
      // The same key with something after it, and a padded or short RSA one.
      `ssh-ed25519 ${ed25519(str("x"))}`,
      `ssh-ed25519 ${ed25519(Buffer.from([0]))}`,
      `ssh-rsa ${rsa(256, Buffer.from([0, 0]))}`,
      `ssh-rsa ${rsa(128)}`,
      LAB_USER_CA,
    ])
      expect(() => readCaKey(bad)).toThrow()
  })
})
