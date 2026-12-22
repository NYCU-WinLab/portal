import { afterAll, beforeAll, expect, mock, test } from "bun:test"
import { createHash, randomBytes, randomUUID } from "node:crypto"

import fixtures from "@/lib/ssh-key-fixtures.json"

// Runs against a real, migrated Postgres named by KEYS_TEST_DATABASE_URL
// and is skipped without one. Keycloak is stubbed: one current lab member.
//
// A key from OpenPGP keeps its day: after it, no service, no member and no
// default is given the key, and a newer copy of the same key moves the day.
const url = process.env.KEYS_TEST_DATABASE_URL
const SUB = randomUUID()
const USERNAME = `keys${randomBytes(3).toString("hex")}`

if (url) process.env.DATABASE_URL = url
const keycloak = await import("@/lib/keycloak")
mock.module("@/lib/keycloak", () => ({
  ...keycloak,
  realmAccounts: async () => [{ id: SUB, username: USERNAME, attributes: {} }],
  labDirectory: async () => new Map([[SUB, { status: "student" }]]),
  findKeycloakUser: async () => null,
}))

const { db } = await import("@/lib/db")
const { sql } = await import("drizzle-orm")
const keys = await import("@/lib/actions/keys")

const token = `wkk_${randomBytes(32).toString("base64url")}`
const slug = `svc-${randomBytes(3).toString("hex")}`
let userId = ""
const actor = () => ({ userId, via: "web" as const })
const add = (name: keyof typeof fixtures, fingerprints?: string[]) =>
  keys.addSshKey.run(actor(), { public_key: fixtures[name].text, fingerprints })
const mine = async () => (await keys.listMySshKeys.run(actor(), {})).keys
const served = async () => {
  const list = await keys.readServiceKeys(token, slug)
  if ("refused" in list) throw new Error("refused")
  return list.members.flatMap((member) => member.keys)
}
const expire = (id: string) =>
  db.execute(sql`
    update ssh_keys set expires_at = now() - interval '1 minute'
    where id = ${id}`)
const clear = async () => {
  await db.execute(sql`delete from ssh_keys where user_id = ${userId}`)
  await db.execute(
    sql`delete from ssh_service_choices where user_id = ${userId}`
  )
}

beforeAll(async () => {
  if (!url) return
  const [member] = (
    await db.execute(sql`
      insert into users (name, email, email_verified, username)
      values ('Keys Expiry Test', ${`${USERNAME}@example.test`}, true, ${USERNAME})
      returning id`)
  ).rows as { id: string }[]
  userId = member.id
  await db.execute(sql`
    insert into accounts (account_id, provider_id, user_id, updated_at)
    values (${SUB}, 'keycloak', ${userId}, now())`)
  await db.execute(sql`
    insert into ssh_services (slug, name, open, token_hash, prefix)
    values (${slug}, 'Keys expiry test', true,
      ${createHash("sha256").update(token).digest("hex")}, 'wkk_')`)
})

afterAll(async () => {
  if (!url) return
  await db.execute(sql`delete from ssh_key_changes where user_id = ${userId}`)
  await db.execute(sql`delete from ssh_services where slug = ${slug}`)
  await db.execute(sql`delete from users where id = ${userId}`)
})

test.skipIf(!url)("a PGP key is served as gpg prints it", async () => {
  await clear()
  const { fingerprint } = await add("pgp-ed25519")
  const [key] = await mine()
  expect(key).toMatchObject({ fingerprint, expired: false })
  expect(key.expiresAt?.getUTCFullYear()).toBe(2099)
  const [type, blob] = fixtures["pgp-ed25519"].ssh[0].split(" ")
  expect(await served()).toEqual([`${type} ${blob} ${USERNAME}`])
})

test.skipIf(!url)(
  "after its day nobody is given the key, nor the next one by default",
  async () => {
    await clear()
    const { id } = await add("pgp-ed25519")
    await add("line-ed25519")
    await expire(id)
    expect(await served()).toEqual([])
    const page = await keys.listMySshKeys.run(actor(), {})
    expect(page.keys.map((key) => key.expired)).toEqual([true, false])
    expect(page.services.find((one) => one.slug === slug)?.keyIds).toEqual([])
    const member = await keys.listMemberSshKeys.run(actor(), {
      username: USERNAME,
    })
    expect(member.keys).toHaveLength(1)
    const everyone = await keys.listSshKeyMembers.run(actor(), {})
    expect(
      everyone.members.find((one) => one.username === USERNAME)?.keys
    ).toHaveLength(1)
  }
)

test.skipIf(!url)(
  "a key that is on and runs out leaves the other keys that are on",
  async () => {
    await clear()
    const first = await add("pgp-ed25519")
    const second = await add("line-ed25519")
    const use = (id: string) =>
      keys.setSshServiceKey.run(actor(), { service: slug, id, used: true })
    await use(second.id)
    expect(await served()).toHaveLength(2)
    await expire(first.id)
    expect(await served()).toHaveLength(1)
    await expect(use(first.id)).rejects.toThrow("過期")
  }
)

test.skipIf(!url)("a newer copy of the same key moves its day", async () => {
  await clear()
  const { id } = await add("pgp-before-renewal")
  await expire(id)
  expect(await served()).toEqual([])
  const preview = await keys.previewSshKeys.run(actor(), {
    public_key: fixtures["pgp-renewed"].text,
  })
  expect(preview.keys.map((key) => key.state)).toEqual(["renew"])
  const again = await add("pgp-renewed")
  expect(again).toMatchObject({ id, keys: [] })
  expect(again.renewed).toHaveLength(1)
  expect((await mine())[0].expiresAt?.getUTCFullYear()).toBe(2050)
  expect(await served()).toHaveLength(1)
  await expect(add("pgp-renewed")).rejects.toThrow("已經加過")
})

test.skipIf(!url)("one of two PGP subkeys has to be named", async () => {
  await clear()
  await expect(add("pgp-two")).rejects.toThrow(/請選 1 把：SHA256:/)
  const { choose, keys: found } = await keys.previewSshKeys.run(actor(), {
    public_key: fixtures["pgp-two"].text,
  })
  expect(choose).toBe(true)
  await add("pgp-two", [found[1].fingerprint])
  expect((await mine()).map((key) => key.fingerprint)).toEqual([
    found[1].fingerprint,
  ])
  await expect(add("pgp-two", ["SHA256:none"])).rejects.toThrow("沒有選的")
})

test.skipIf(!url)("nothing of a refused paste is saved", async () => {
  await clear()
  await expect(
    keys.addSshKey.run(actor(), {
      public_key: `${fixtures["line-ed25519"].text}hello`,
    })
  ).rejects.toThrow("第 2 行")
  expect(await mine()).toEqual([])
})
