import { afterAll, beforeAll, expect, mock, test } from "bun:test"
import { randomBytes, randomUUID } from "node:crypto"

// Runs against a real, migrated Postgres named by KEYS_TEST_DATABASE_URL
// and is skipped without one. Keycloak is stubbed: one enabled member who is
// a current lab member.
//
// A key turned on for a service by code older than ssh_service_choices
// (PR 305) has no choice row. Deleting that key must not hand the service the
// member's first key, which the member never turned on for it (issue 306).
const url = process.env.KEYS_TEST_DATABASE_URL
const SUB = randomUUID()
const USERNAME = `keys${randomBytes(3).toString("hex")}`

if (url) process.env.DATABASE_URL = url
const keycloak = await import("@/lib/keycloak")
mock.module("@/lib/keycloak", () => ({
  ...keycloak,
  realmAccounts: async () => [{ id: SUB, username: USERNAME, attributes: {} }],
  labDirectory: async () => new Map([[SUB, { status: "student" }]]),
}))

const { db } = await import("@/lib/db")
const { sql } = await import("drizzle-orm")
const keys = await import("@/lib/actions/keys")

const token = `wkk_${randomBytes(32).toString("base64url")}`
const slug = `svc-${randomBytes(3).toString("hex")}`
// A service that is not open: the member reads it only through a grant.
const restrictedToken = `wkk_${randomBytes(32).toString("base64url")}`
const restrictedSlug = `svc-${randomBytes(3).toString("hex")}`
let restrictedId = ""
let userId = ""
let second = ""

beforeAll(async () => {
  if (!url) return
  const { createHash } = await import("node:crypto")
  const [member] = (
    await db.execute(sql`
      insert into users (name, email, email_verified)
      values ('Keys Test', ${`${USERNAME}@example.test`}, true)
      returning id`)
  ).rows as { id: string }[]
  userId = member.id
  await db.execute(sql`
    insert into accounts (account_id, provider_id, user_id, updated_at)
    values (${SUB}, 'keycloak', ${userId}, now())`)
  const [service] = (
    await db.execute(sql`
      insert into ssh_services (slug, name, open, token_hash, prefix)
      values (${slug}, 'Keys test', true,
        ${createHash("sha256").update(token).digest("hex")}, 'wkk_')
      returning id`)
  ).rows as { id: string }[]
  const inserted = (
    await db.execute(sql`
      insert into ssh_keys
        (user_id, label, type, blob, fingerprint, source, created_at)
      values
        (${userId}, 'first', 'ssh-ed25519', 'AAAAfirst', ${`fp1-${SUB}`},
          'paste', now() - interval '1 minute'),
        (${userId}, 'second', 'ssh-ed25519', 'AAAAsecond', ${`fp2-${SUB}`},
          'paste', now()),
        (${userId}, 'third', 'ssh-ed25519', 'AAAAthird', ${`fp3-${SUB}`},
          'paste', now())
      returning id, label`)
  ).rows as { id: string; label: string }[]
  second = inserted.find((row) => row.label === "second")!.id
  const third = inserted.find((row) => row.label === "third")!.id
  // What code before PR 305 left: the second key on, and no choice row.
  await db.execute(sql`
    insert into ssh_key_services (key_id, service_id)
    values (${second}, ${service.id})`)
  const [restricted] = (
    await db.execute(sql`
      insert into ssh_services (slug, name, open, token_hash, prefix)
      values (${restrictedSlug}, 'Keys test restricted', false,
        ${createHash("sha256").update(restrictedToken).digest("hex")}, 'wkk_')
      returning id`)
  ).rows as { id: string }[]
  restrictedId = restricted.id
  // The same legacy state on a granted service: the third key on, no
  // choice row.
  await db.execute(sql`
    insert into ssh_service_grants (service_id, user_id, granted_by)
    values (${restrictedId}, ${userId}, ${userId})`)
  await db.execute(sql`
    insert into ssh_key_services (key_id, service_id)
    values (${third}, ${restrictedId})`)
})

afterAll(async () => {
  if (!url) return
  await db.execute(sql`delete from ssh_services where slug = ${slug}`)
  await db.execute(sql`delete from ssh_services where slug = ${restrictedSlug}`)
  await db.execute(sql`delete from users where id = ${userId}`)
})

const read = async (key = token, service = slug) => {
  const result = await keys.readServiceKeys(key, service, USERNAME)
  if ("refused" in result) throw new Error(`refused ${result.refused}`)
  return result.members
}

test.skipIf(!url)(
  "a service reads only the key the member turned on",
  async () => {
    expect(await read()).toEqual([
      { username: USERNAME, keys: [`ssh-ed25519 AAAAsecond ${USERNAME}`] },
    ])
  }
)

test.skipIf(!url)(
  "deleting the only key on leaves the service with none, not the first key",
  async () => {
    await keys.deleteSshKey.run({ userId, via: "web" }, { id: second })
    expect(await read()).toEqual([])
  }
)

test.skipIf(!url)(
  "a revoke and a new grant leave the service with none, not the first key",
  async () => {
    const readRestricted = () => read(restrictedToken, restrictedSlug)
    expect(await readRestricted()).toEqual([
      { username: USERNAME, keys: [`ssh-ed25519 AAAAthird ${USERNAME}`] },
    ])
    const admin = { userId, via: "web" as const }
    await keys.revokeSshServiceGrant.run(admin, {
      id: restrictedId,
      user_id: userId,
    })
    expect(await readRestricted()).toEqual([])
    await keys.grantSshService.run(admin, {
      id: restrictedId,
      user_id: userId,
    })
    expect(await readRestricted()).toEqual([])
  }
)
