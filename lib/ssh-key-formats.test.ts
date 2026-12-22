import { expect, test } from "bun:test"

import { refuseKeyText } from "@/lib/ssh-key-text"
import { readPublicKeys } from "@/lib/ssh-key-formats"
import { hostedKeys } from "@/lib/ssh-keys"

// Real keys with made-up names, each beside what gpg --export-ssh-key or
// ssh-keygen -i printed for it (scripts/ssh-key-fixtures.sh).
import fixtures from "./ssh-key-fixtures.json"

const all: Record<string, { text: string; ssh: string[] }> = fixtures
const line = (key: { type: string; blob: string; comment: string }) =>
  [key.type, key.blob, key.comment].filter(Boolean).join(" ")
const refusal = (text: string) =>
  readPublicKeys(text).then(
    () => "taken",
    (error: Error) => error.message
  )

// gpg takes a 1024-bit RSA key; the portal does not.
const taken = Object.entries(all).filter(
  ([name, { ssh }]) => ssh.length > 0 && name !== "pgp-rsa1024"
)

test("there is a key for every form", () => {
  expect(taken.length).toBeGreaterThanOrEqual(24)
})

for (const [name, { text, ssh }] of taken)
  test(`${name} reads as the tools print it`, async () => {
    const { keys } = await readPublicKeys(text)
    // ssh-keygen -i drops the comment of an SSH2 file; the portal keeps it.
    const shown = keys.map((key) =>
      line(name.startsWith("ssh2-") ? { ...key, comment: "" } : key)
    )
    // gpg prints one key, the newest; the others are the member's to pick.
    expect(shown[0]).toBe(ssh[0])
    expect(shown).toHaveLength(name === "pgp-two" ? 2 : 1)
  })

test("Windows line ends and text around a block change nothing", async () => {
  const { text, ssh } = all["pgp-ed25519"]
  const { keys } = await readPublicKeys(
    `\r\n# my key\r\n${text.replaceAll("\n", "\r\n")}\r\n`
  )
  expect(keys.map(line)).toEqual(ssh)
})

test("an SSH2 comment becomes the comment", async () => {
  const { keys } = await readPublicKeys(all["ssh2-puttygen"].text)
  expect(keys[0].comment).toStartWith("a long comment of made-up words")
})

test("several lines, blank lines and comments, each key once", async () => {
  const { keys, choose } = await readPublicKeys(
    [
      "# laptop",
      all["line-ed25519"].text,
      "",
      all["line-ecdsa256"].text,
      all["line-ed25519"].text,
    ].join("\n")
  )
  expect(keys.map(line)).toEqual([
    ...all["line-ed25519"].ssh,
    ...all["line-ecdsa256"].ssh,
  ])
  expect(choose).toBe(false)
})

test("two valid subkeys are the member's to pick, newest first", async () => {
  const { keys, choose } = await readPublicKeys(all["pgp-two"].text)
  expect(choose).toBe(true)
  expect(keys.map((key) => key.type)).toEqual(["ssh-rsa", "ssh-ed25519"])
})

test("the earlier day of the PGP key and its subkey is kept", async () => {
  const ends = async (name: string) =>
    (await readPublicKeys(all[name].text)).keys[0].expiresAt
  expect((await ends("pgp-before-renewal"))?.getUTCFullYear()).toBe(2040)
  expect((await ends("pgp-renewed"))?.getUTCFullYear()).toBe(2050)
  expect(await ends("pgp-primary")).toBeNull()
  // An SSH line cannot say, which is not the same as never.
  expect(await ends("line-ed25519")).toBeUndefined()
})

const ed = all["line-ed25519"].text.trim()
const [edType, edBlob] = ed.split(" ")
/** The first line of a private key: no real one is kept here. */
const privateBlock = (kind: string) =>
  `-----BEGIN ${`${kind} PRIVATE`.trim()} KEY-----\nx`
const refused: [string, string, RegExp][] = [
  [
    "a PGP key with no authentication subkey",
    all["pgp-no-auth"].text,
    /沒有驗證.*gpg --quick-add-key [0-9A-F]{40} ed25519 auth/,
  ],
  ["a revoked PGP key", all["pgp-revoked"].text, /已經撤銷/],
  ["a revoked subkey", all["pgp-revoked-subkey"].text, /子金鑰已經撤銷/],
  [
    "an expired PGP key",
    all["pgp-expired"].text,
    /過期了.*gpg --quick-set-expire [0-9A-F]{40} 1y，/,
  ],
  [
    "an expired subkey",
    all["pgp-expired-subkey"].text,
    /子金鑰在 .* 過期了.*1y [0-9A-F]{40}/,
  ],
  [
    "a PGP curve SSH does not have",
    all["pgp-brainpoolp256r1"].text,
    /SSH 不收這種金鑰/,
  ],
  [
    "a short RSA key in PGP",
    all["pgp-rsa1024"].text,
    /只有 1024 位元，至少要 2048/,
  ],
  [
    "a short RSA key in PEM",
    all["pem-rsa1024"].text,
    /只有 1024 位元，至少要 2048/,
  ],
  ["a DSA key in PEM", all["pem-dsa"].text, /DSA 金鑰太弱/],
  ["a DSA line", "ssh-dss AAAAB3NzaC1kc3MAAACBAP made@up", /DSA 金鑰太弱/],
  ["an X25519 key", all["pem-x25519"].text, /SSH 不收這種金鑰/],
  ["an SSH certificate", all.certificate.text, /SSH 憑證.*「憑證」分頁/],
  ["an X.509 certificate", all.x509.text, /X\.509 憑證.*openssl x509/],
  [
    "a line with options",
    `from="192.0.2.1",command="ls -l" ${ed}`,
    /前面有其他設定/,
  ],
  [
    "a line with options and no spaces in them",
    `no-pty ${ed}`,
    /前面有其他設定/,
  ],
  ["a cut line", `${edType} ${edBlob.slice(0, 40)}`, /不完整/],
  ["a line with no key", edType, /不完整/],
  ["a type that is not the blob's", `ssh-rsa ${edBlob}`, /不完整/],
  [
    "a blob with more after the key",
    `${edType} ${Buffer.concat([Buffer.from(edBlob, "base64"), Buffer.from("x")]).toString("base64")}`,
    /不完整/,
  ],
  [
    "a PGP block cut before its end",
    all["pgp-ed25519"].text.slice(0, 300),
    /內容不完整/,
  ],
  [
    "a PGP block with lines missing",
    all["pgp-ed25519"].text.split("\n").toSpliced(4, 3).join("\n"),
    /讀不出來|沒有驗證|簽章不對/,
  ],
  [
    "a PEM block with lines missing",
    all["pem-rsa"].text.split("\n").toSpliced(2, 3).join("\n"),
    /讀不出來/,
  ],
  [
    "an SSH2 block with lines missing",
    all["ssh2-rsa3072"].text.split("\n").toSpliced(4, 2).join("\n"),
    /不完整/,
  ],
  [
    "a huge block",
    all["pgp-ed25519"].text.replace("\n\n", `\n\n${"A".repeat(300_000)}\n`),
    /超過 256 KB/,
  ],
  ["plain words", "hello", /這不是公鑰/],
  ["nothing but comments", "# nothing\n\n", /請貼上公鑰/],
  ["a second line that is no key", `${ed}\nhello`, /^第 2 行：這不是公鑰/],
  ["an OpenSSH private key", privateBlock("OPENSSH"), /這是私鑰/],
  ["a PEM private key", privateBlock(""), /這是私鑰/],
  ["an encrypted PEM private key", privateBlock("ENCRYPTED"), /這是私鑰/],
  [
    "an SSH2 private key",
    "---- BEGIN SSH2 ENCRYPTED PRIVATE KEY ----\nx",
    /這是私鑰/,
  ],
  ["a PGP private key", "-----BEGIN PGP PRIVATE KEY BLOCK-----\nx", /PGP 私鑰/],
  [
    "a PuTTY .ppk",
    "PuTTY-User-Key-File-3: ssh-ed25519\nEncryption: none",
    /PuTTY 私鑰檔/,
  ],
  [
    "a private key after a public one",
    `${ed}\n${privateBlock("RSA")}`,
    /這是私鑰/,
  ],
  ["a binary file", "\u0099\u0001\ufffd\u0004", /二進位檔/],
]
for (const [name, text, why] of refused)
  test(`${name} is refused with the reason`, async () => {
    expect(await refusal(text)).toMatch(why)
  })

test("a private key is refused before anything reads it", () => {
  expect(refuseKeyText(privateBlock("EC"))).toContain("私鑰")
  expect(refuseKeyText(ed)).toBeNull()
})

/** The armored block with its packets changed. */
const rearmor = (text: string, change: (bytes: Buffer) => Buffer) => {
  const body = text
    .split("\n")
    .slice(2)
    .filter((part) => part && !/^[-=]/.test(part))
  const bytes = change(Buffer.from(body.join(""), "base64"))
  return `-----BEGIN PGP PUBLIC KEY BLOCK-----\n\n${bytes.toString("base64").replace(/.{64}/g, "$&\n")}\n-----END PGP PUBLIC KEY BLOCK-----\n`
}

test("a subkey whose signature does not hold is refused", async () => {
  const same = rearmor(all["pgp-ed25519"].text, (bytes) => bytes)
  expect((await readPublicKeys(same)).keys).toHaveLength(1)
  const forged = rearmor(all["pgp-ed25519"].text, (bytes) => {
    bytes[bytes.length - 1] ^= 1
    return bytes
  })
  expect(await refusal(forged)).toMatch(/簽章不對/)
})

test("another person's subkey moved into a key is refused", async () => {
  // The primary key and name of one, the subkey and its signature of another.
  const { readKey, PacketList } = await import("openpgp")
  const victim = await readKey({ armoredKey: all["pgp-no-auth"].text })
  const other = await readKey({ armoredKey: all["pgp-ed25519"].text })
  const list = new PacketList()
  const packets = [...victim.toPacketList(), ...other.toPacketList().slice(3)]
  list.push(...(packets as never[]))
  const bytes = Buffer.from(list.write())
  const mixed = rearmor(all["pgp-no-auth"].text, () => bytes)
  expect(await refusal(mixed)).toMatch(/簽章不對/)
})

test("100 subkeys read in well under a second", async () => {
  const start = performance.now()
  const { keys } = await readPublicKeys(all["pgp-100-subkeys"].text)
  expect(keys).toHaveLength(1)
  expect(performance.now() - start).toBeLessThan(1000)
})

test("more than 20 lines at once are refused", async () => {
  const lines = Array.from({ length: 21 }, (_, i) => {
    const bytes = Buffer.from(edBlob, "base64")
    bytes[bytes.length - 1] = i
    return `${edType} ${bytes.toString("base64")}`
  })
  expect(await refusal(lines.join("\n"))).toMatch(/一次最多 20 把/)
  expect((await readPublicKeys(lines.slice(1).join("\n"))).keys).toHaveLength(
    20
  )
})

test("a hardware key is taken", async () => {
  const part = (value: Buffer | string) => {
    const bytes = Buffer.from(value as Buffer)
    const length = Buffer.alloc(4)
    length.writeUInt32BE(bytes.length)
    return Buffer.concat([length, bytes])
  }
  const type = "sk-ssh-ed25519@openssh.com"
  const blob = Buffer.concat([type, Buffer.alloc(32, 7), "ssh:"].map(part))
  const { keys } = await readPublicKeys(
    `${type} ${blob.toString("base64")} yubi`
  )
  expect(keys[0]).toMatchObject({ type, comment: "yubi" })
})

test("a host's list keeps its good keys and counts the others", async () => {
  const original = globalThis.fetch
  globalThis.fetch = (async () =>
    new Response(`${ed}\nssh-dss AAAAB3NzaC1kc3M=\n\n`)) as never
  try {
    const { keys, refused } = await hostedKeys("github", "made-up")
    expect(keys.map(line)).toEqual([ed])
    expect(refused).toBe(1)
  } finally {
    globalThis.fetch = original
  }
})
