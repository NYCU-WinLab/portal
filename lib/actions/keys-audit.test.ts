import { afterAll, beforeAll, expect, mock, test } from "bun:test"
import { randomBytes, randomUUID } from "node:crypto"

// Runs against a real, migrated Postgres named by KEYS_TEST_DATABASE_URL
// and is skipped without one. Keycloak is stubbed: one enabled member who is
// a current lab member.
//
// Every key a service reads must leave a use_key row in ssh_key_changes. The
// first set_ssh_service_key for a service writes down the member's first key,
// which the service used by default; that row needs its own use_key entry
// (issue 306).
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
const slugs = [0, 1].map(() => `svc-${randomBytes(3).toString("hex")}`)
const fp = { first: `fp1-${SUB}`, second: `fp2-${SUB}` }
const ids = { first: "", second: "" }
let userId = ""

beforeAll(async () => {
  if (!url) return
  const { createHash } = await import("node:crypto")
  const [member] = (
    await db.execute(sql`
      insert into users (name, email, email_verified)
      values ('Keys Audit Test', ${`${USERNAME}@example.test`}, true)
      returning id`)
  ).rows as { id: string }[]
  userId = member.id
  await db.execute(sql`
    insert into accounts (account_id, provider_id, user_id, updated_at)
    values (${SUB}, 'keycloak', ${userId}, now())`)
  for (const slug of slugs)
    await db.execute(sql`
      insert into ssh_services (slug, name, open, token_hash, prefix)
      values (${slug}, 'Keys audit test', true,
        ${createHash("sha256").update(`${token}${slug}`).digest("hex")},
        'wkk_')`)
  const inserted = (
    await db.execute(sql`
      insert into ssh_keys
        (user_id, label, type, blob, fingerprint, source, created_at)
      values
        (${userId}, 'first', 'ssh-ed25519', 'AAAAfirst', ${fp.first},
          'paste', now() - interval '1 minute'),
        (${userId}, 'second', 'ssh-ed25519', 'AAAAsecond', ${fp.second},
          'paste', now())
      returning id, label`)
  ).rows as { id: string; label: "first" | "second" }[]
  for (const row of inserted) ids[row.label] = row.id
})

afterAll(async () => {
  if (!url) return
  await db.execute(sql`delete from ssh_key_changes where user_id = ${userId}`)
  for (const slug of slugs)
    await db.execute(sql`delete from ssh_services where slug = ${slug}`)
  await db.execute(sql`delete from users where id = ${userId}`)
})

const changes = async (service: string) =>
  (
    await db.execute(sql`
      select action, fingerprint from ssh_key_changes
      where user_id = ${userId} and service = ${service}
      order by at, id`)
  ).rows as { action: string; fingerprint: string }[]

const actor = () => ({ userId, via: "web" as const })

test.skipIf(!url)(
  "turning the first key on for a service records use_key for it",
  async () => {
    const result = await keys.setSshServiceKey.run(actor(), {
      service: slugs[0],
      id: ids.first,
      used: true,
    })
    expect(result.keyIds).toEqual([ids.first])
    expect(await changes(slugs[0])).toEqual([
      { action: "use_key", fingerprint: fp.first },
    ])
  }
)

test.skipIf(!url)(
  "turning a second key on records use_key for the first key it keeps too",
  async () => {
    const result = await keys.setSshServiceKey.run(actor(), {
      service: slugs[1],
      id: ids.second,
      used: true,
    })
    expect(result.keyIds).toEqual([ids.first, ids.second])
    expect(
      (await changes(slugs[1])).filter((row) => row.action === "use_key")
    ).toHaveLength(2)
    expect(await changes(slugs[1])).toContainEqual({
      action: "use_key",
      fingerprint: fp.first,
    })
  }
)
