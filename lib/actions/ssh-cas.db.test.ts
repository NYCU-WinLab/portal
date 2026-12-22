import { afterAll, beforeAll, beforeEach, expect, mock, test } from "bun:test"
import { createHash, randomBytes, randomUUID } from "node:crypto"

import type { Actor } from "@/lib/actions/define"

// Runs against a real, migrated Postgres named by KEYS_TEST_DATABASE_URL and
// is skipped without one. Keycloak is stubbed: alice and bob, current members
// until a test says otherwise.
const url = process.env.KEYS_TEST_DATABASE_URL
if (url) process.env.DATABASE_URL = url

const tag = randomBytes(3).toString("hex")
const people = {
  alice: { sub: randomUUID(), username: `alice${tag}`, id: "" },
  bob: { sub: randomUUID(), username: `bob${tag}`, id: "" },
}
const gone = new Set<string>()
let down = false
const keycloak = await import("@/lib/keycloak")
const all = Object.values(people)
const up = <T>(value: T) => {
  if (down) throw new Error("Keycloak is down")
  return value
}
mock.module("@/lib/keycloak", () => ({
  ...keycloak,
  realmAccounts: async () =>
    all.map(({ sub, username }) => ({ id: sub, username, attributes: {} })),
  labDirectory: async () =>
    new Map(all.map(({ sub }) => [sub, { status: "student" }])),
  findKeycloakUser: async (sub: string) =>
    up({
      id: sub,
      username: all.find((one) => one.sub === sub)!.username,
      enabled: !gone.has(sub),
    }),
  getKeycloakUserGroupPaths: async () => up(["/lab-member/master"]),
}))

const { db } = await import("@/lib/db")
const { sql } = await import("drizzle-orm")
const { runAction } = await import("@/lib/actions/define")
const keys = await import("@/lib/actions/keys")
const cas = await import("@/lib/actions/ssh-cas")
const { serviceKeys } = await import("@/app/api/ssh-keys/services/service-keys")

const services = {
  open: { slug: `open-${tag}`, token: "", id: "", isOpen: true },
  closed: { slug: `closed-${tag}`, token: "", id: "", isOpen: false },
}
const web = (who: keyof typeof people): Actor => ({
  userId: people[who].id,
  via: "web",
})
const agent = (who: keyof typeof people): Actor => ({
  userId: people[who].id,
  via: "mcp",
})

const newKey = () => {
  const part = (value: string | Buffer) => {
    const size = Buffer.alloc(4)
    size.writeUInt32BE(Buffer.from(value).length)
    return Buffer.concat([size, Buffer.from(value)])
  }
  const blob = Buffer.concat([part("ssh-ed25519"), part(randomBytes(32))])
  return `ssh-ed25519 ${blob.toString("base64")}`
}
const input = (public_key: string, more = {}) => ({
  public_key,
  principals: ["lab-agent"],
  source_addresses: ["203.0.113.0/24"],
  services: [services.open.slug],
  ...more,
})
const register = (actor: Actor, key: string, more = {}) =>
  runAction(cas.registerSshCa, actor, input(key, more))

async function read(
  service: { slug: string; token: string },
  { username = undefined as string | undefined, format = "text" } = {}
) {
  const response = await serviceKeys(
    new Request(`http://localhost/x?format=${format}`, {
      headers: { authorization: `Bearer ${service.token}` },
    }),
    service.slug,
    username
  )
  expect(response.status).toBe(200)
  return response.text()
}
const listed = async (key: string, service = services.open) =>
  (await read(service)).split("\n").filter((line) => line.includes(key))
const mine = async (who: keyof typeof people) =>
  (await runAction(cas.listMySshCas, web(who), {})).cas
const log = async () =>
  (
    await db.execute<{ action: string; detail: string | null }>(sql`
      select action, detail from ssh_key_changes
      where user_id in (${people.alice.id}, ${people.bob.id})
        and action like '%\\_ca' order by at, id`)
  ).rows
const age = (key: string, interval: string) =>
  db.execute(sql`
    update ssh_cas set expires_at = now() + ${interval}::interval
    where blob = ${key.split(" ")[1]}`)

beforeAll(async () => {
  if (!url) return
  for (const one of all) {
    const { rows } = await db.execute<{ id: string }>(sql`
      insert into users (name, email, email_verified, username)
      values ('CA Test', ${`${one.username}@example.invalid`}, true,
        ${one.username}) returning id`)
    one.id = rows[0].id
    await db.execute(sql`
      insert into accounts (account_id, provider_id, user_id, updated_at)
      values (${one.sub}, 'keycloak', ${one.id}, now())`)
  }
  for (const service of Object.values(services)) {
    service.token = `wkk_${randomBytes(32).toString("base64url")}`
    const { rows } = await db.execute<{ id: string }>(sql`
      insert into ssh_services (slug, name, open, token_hash, prefix, list_read_at)
      values (${service.slug}, 'CA test', ${service.isOpen},
        ${createHash("sha256").update(service.token).digest("hex")}, 'wkk_', now())
      returning id`)
    service.id = rows[0].id
  }
})

beforeEach(async () => {
  if (!url) return
  gone.clear()
  down = false
  const ids = sql`(${people.alice.id}, ${people.bob.id})`
  await db.execute(sql`delete from ssh_cas where user_id in ${ids}`)
  await db.execute(sql`delete from ssh_keys where user_id in ${ids}`)
  await db.execute(sql`delete from ssh_key_changes where user_id in ${ids}`)
})

afterAll(async () => {
  if (!url) return
  for (const { id } of all) {
    await db.execute(sql`delete from ssh_key_changes where user_id = ${id}`)
    await db.execute(sql`delete from users where id = ${id}`)
  }
  for (const { id } of Object.values(services))
    await db.execute(sql`delete from ssh_services where id = ${id}`)
  await db.execute(
    sql`delete from mail_outbox where kind = 'ssh_ca_expiry' and subject like ${`%${tag}%`}`
  )
})

test.skipIf(!url)(
  "a CA is listed for its service only, never as a login key",
  async () => {
    const key = newKey()
    const added = await register(web("alice"), key, {
      label: 'x" ssh-rsa AAAA',
      description: "line\nbreak",
    })
    expect(added.status).toBe("active")
    expect(await listed(key)).toEqual([
      `cert-authority,principals="lab-agent",from="203.0.113.0/24" ${key} member-ca:${people.alice.username}`,
    ])
    expect(await listed(key, services.closed)).toEqual([])

    // Whoever reads plain keys never sees it.
    const { username } = people.alice
    const blob = key.split(" ")[1]
    for (const text of [
      await read(services.open, { format: "json" }),
      await read(services.open, { username }),
      await read(services.open, { username, format: "json" }),
      JSON.stringify(
        await runAction(keys.listMemberSshKeys, web("bob"), { username })
      ),
      JSON.stringify(await runAction(keys.listSshKeyMembers, web("bob"), {})),
      JSON.stringify(await runAction(keys.listMySshKeys, web("alice"), {})),
    ])
      expect(text).not.toContain(blob)
    expect(await log()).toEqual([
      {
        action: "add_ca",
        detail: `principals=lab-agent from=203.0.113.0/24 services=${services.open.slug}`,
      },
    ])
  }
)

test.skipIf(!url)("an agent asks, the member lets in", async () => {
  const key = newKey()
  const asked = await register(agent("alice"), key)
  expect(asked.status).toBe("waiting")
  expect(await listed(key)).toEqual([])
  const confirm = (actor: Actor, id: string) =>
    runAction(cas.confirmSshCa, actor, { id })
  for (const actor of [
    agent("alice"),
    { ...web("alice"), via: "api" as const, tokenId: "k" },
    { ...web("alice"), via: "app" as const },
    { ...web("alice"), agent: "stanny" as const },
    web("bob"),
  ])
    await expect(confirm(actor, asked.id)).rejects.toThrow()
  expect(await listed(key)).toEqual([])
  await confirm(web("alice"), asked.id)
  expect(await listed(key)).toHaveLength(1)

  // Wider waits too, beside what was confirmed; asking again gives a new
  // id, so a page that shows the first cannot confirm the second.
  const wider = { principals: ["lab-agent", "more"] }
  const first = await register(agent("alice"), key, wider)
  const second = await register(agent("alice"), key, {
    source_addresses: ["10.1.0.0/16"],
  })
  expect((await mine("alice")).map((ca) => ca.status)).toEqual([
    "active",
    "waiting",
  ])
  expect((await listed(key))[0]).toContain(
    'principals="lab-agent",from="203.0.113.0/24"'
  )
  await expect(confirm(web("alice"), first.id)).rejects.toThrow()
  await confirm(web("alice"), second.id)
  expect(await listed(key)).toHaveLength(1)
  expect((await listed(key))[0]).toContain('from="10.1.0.0/16"')
  expect((await log()).map((row) => row.action)).toEqual([
    "request_ca",
    "add_ca",
    "request_ca",
    "request_ca",
    "change_ca",
  ])
})

test.skipIf(!url)("a key is a login key or one member's CA", async () => {
  const [login, ca, other] = [newKey(), newKey(), newKey()]
  await runAction(keys.addSshKey, web("bob"), { public_key: login })
  await expect(register(web("alice"), login)).rejects.toThrow("登入金鑰")
  await register(web("alice"), ca)
  await expect(register(web("bob"), ca)).rejects.toThrow("別的成員")
  await expect(
    runAction(keys.addSshKey, web("alice"), { public_key: ca })
  ).rejects.toThrow("CA")
  // One that only waits holds nobody up, and is checked again when confirmed.
  const waiting = await register(agent("alice"), other)
  await register(web("bob"), other)
  await expect(
    runAction(cas.confirmSshCa, web("alice"), { id: waiting.id })
  ).rejects.toThrow("別的成員")
})

test.skipIf(!url)("refuses what it must, and keeps nothing", async () => {
  const bad = [
    { principals: [] },
    { source_addresses: [] },
    { services: [] },
    { principals: [people.bob.username] },
    { principals: [`${people.bob.username.toUpperCase()}@winlab.tw`] },
    { principals: ["agent:kilo"] },
    { principals: ["svc:b09"] },
    { principals: ['a",command="id'] },
    { source_addresses: ["0.0.0.0/0"] },
    { source_addresses: ["::/0"] },
    { source_addresses: ['203.0.113.0/24",command="id'] },
    { services: [services.closed.slug] },
    { services: ["nothing-here"] },
  ]
  for (const more of bad)
    await expect(register(web("alice"), newKey(), more)).rejects.toThrow()
  await expect(
    register({ ...web("alice"), tokenId: "k", via: "api" }, newKey())
  ).rejects.toThrow()
  expect(await mine("alice")).toEqual([])
  // Their own account is theirs to use.
  await register(web("alice"), newKey(), {
    principals: [people.alice.username],
  })
})

test.skipIf(!url)(
  "only a service that reads the list of every member takes a CA",
  async () => {
    const readAt = (at: string | null) =>
      db.execute(sql`
        update ssh_services set list_read_at = now() - ${at}::interval
        where id = ${services.open.id}`)
    const takes = async () =>
      (await runAction(keys.listMySshKeys, web("alice"), {})).services.find(
        (one) => one.slug === services.open.slug
      )?.takesCa
    const key = newKey()
    const { id } = await register(web("alice"), key)
    try {
      await readAt(null)
      // JSON and the list of one member carry no CA.
      await read(services.open, { format: "json" })
      await read(services.open, { username: people.alice.username })
      expect(await takes()).toBe(false)
      for (const actor of [web("alice"), agent("alice")])
        await expect(register(actor, newKey())).rejects.toThrow("不收")
      expect((await mine("alice")).map((ca) => ca.services)).toEqual([[]])

      // The line is there for whoever reads it, and then the service counts.
      expect(await listed(key)).toHaveLength(1)
      expect(await takes()).toBe(true)
      expect((await mine("alice"))[0].services).toEqual([services.open.slug])
      // One in an older registration does not hold up confirming the rest.
      await db.execute(sql`
        insert into ssh_service_grants (service_id, user_id)
        values (${services.closed.id}, ${people.alice.id})`)
      const both = await register(agent("alice"), newKey(), {
        services: [services.open.slug, services.closed.slug],
      })
      await readAt("31 days")
      expect(await takes()).toBe(false)
      await runAction(cas.confirmSshCa, web("alice"), { id: both.id })
      expect(
        (await mine("alice")).find((ca) => ca.id === both.id)
      ).toMatchObject({ status: "active", services: [services.closed.slug] })
      await runAction(cas.deleteSshCa, web("alice"), { id })
    } finally {
      await readAt("0 days")
      await db.execute(sql`
        delete from ssh_service_grants where service_id = ${services.closed.id}`)
    }
  }
)

test.skipIf(!url)("ends with the member's access", async () => {
  const key = newKey()
  const id = services.closed.id
  const grant = () =>
    db.execute(sql`
      insert into ssh_service_grants (service_id, user_id)
      values (${id}, ${people.alice.id})`)
  await grant()
  await register(web("alice"), key, {
    services: [services.open.slug, services.closed.slug],
  })
  expect(await listed(key, services.closed)).toHaveLength(1)
  gone.add(people.alice.sub)
  expect(await listed(key)).toEqual([])
  expect(await listed(key, services.closed)).toEqual([])
  gone.clear()
  await db.execute(sql`
    insert into admins (app, user_id) values ('portal', ${people.bob.id})`)
  await runAction(keys.revokeSshServiceGrant, web("bob"), {
    id,
    user_id: people.alice.id,
  })
  expect(await listed(key, services.closed)).toEqual([])
  // Given the service again, the CA stays out until its member adds it.
  await grant()
  expect(await listed(key, services.closed)).toEqual([])
  expect(await listed(key)).toHaveLength(1)
})

test.skipIf(!url)(
  "removed or expired is gone at the next read, Keycloak or not",
  async () => {
    const [removed, expired] = [newKey(), newKey()]
    const { id } = await register(web("alice"), removed)
    await register(web("alice"), expired)
    expect(await listed(removed)).toHaveLength(1)
    down = true
    // The last good list stands in, with the CAs as they are now.
    expect(await listed(removed)).toHaveLength(1)
    await runAction(cas.deleteSshCa, web("alice"), { id })
    await age(expired, "-1 second")
    expect(await listed(removed)).toEqual([])
    expect(await listed(expired)).toEqual([])
    await expect(
      runAction(cas.deleteSshCa, web("bob"), { id })
    ).rejects.toThrow()
  }
)

test.skipIf(!url)(
  "using the portal moves the date, never revives or widens",
  async () => {
    const [near, over, waits] = [newKey(), newKey(), newKey()]
    await register(web("alice"), near)
    await register(web("alice"), over)
    await register(agent("alice"), waits)
    await age(near, "3 days")
    await age(over, "-1 day")
    const before = await mine("alice")
    await cas.renewSshCas(people.alice.id)
    const after = await mine("alice")
    const days = (at: string | null) =>
      at && Math.round((Date.parse(at) - Date.now()) / 86_400_000)
    expect(after.map((ca) => [ca.status, days(ca.expires_at)])).toEqual([
      ["active", 90],
      ["expired", -1],
      ["waiting", null],
    ])
    const scopeOf = (list: typeof before) =>
      list.map((ca) => ({ ...ca, expires_at: null }))
    expect(scopeOf(after)).toEqual(scopeOf(before))
    expect(await listed(over)).toEqual([])
    expect(await listed(waits)).toEqual([])
    // Nothing in the log for it; restoring one is a change, and one click.
    const wrote = (await log()).length
    await runAction(cas.confirmSshCa, web("alice"), { id: after[1].id })
    expect(await listed(over)).toHaveLength(1)
    const rows = await log()
    expect(rows).toHaveLength(wrote + 1)
    expect(rows.at(-1)?.action).toBe("restore_ca")
  }
)

test.skipIf(!url)("reminds once, a current member only", async () => {
  const [mail, far, left] = [newKey(), newKey(), newKey()]
  await register(web("alice"), mail, { label: `near ${tag}` })
  await register(web("alice"), far, { label: `far ${tag}` })
  await register(web("bob"), left, { label: `left ${tag}` })
  await age(mail, "6 days")
  await age(far, "8 days")
  await age(left, "6 days")
  gone.add(people.bob.sub)
  // Two portals run at once during a deploy.
  await Promise.all([cas.remindSshCas(), cas.remindSshCas()])
  await cas.remindSshCas()
  const { rows } = await db.execute<{ subject: string }>(sql`
    select subject from mail_outbox where subject like ${`%${tag}%`}`)
  expect(rows).toHaveLength(1)
  expect(rows[0].subject).toContain(`near ${tag}`)
})
