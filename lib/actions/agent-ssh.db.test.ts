import { afterAll, beforeAll, beforeEach, expect, mock, test } from "bun:test"
import { createHash, randomBytes, randomUUID } from "node:crypto"

// SSH certificates for agents (issue 826) against a real, migrated Postgres
// named by KEYS_TEST_DATABASE_URL; skipped without one. Keycloak is stubbed,
// and so is the CA: it asks back the way step-ca does, with the finished
// certificate, and "signs" only on a yes. Made-up members only.
const url = process.env.KEYS_TEST_DATABASE_URL
if (url) process.env.DATABASE_URL = url
process.env.BETTER_AUTH_SECRET ??= "test-secret-test-secret-test-secret"
process.env.SSH_AGENT_CA_KEY = "set"

const TAG = `as${randomBytes(3).toString("hex")}`
const SUB = randomUUID()
const OTHER_SUB = randomUUID()
const people = {
  [SUB]: { username: `${TAG}-alice`, enabled: true, group: "master" },
  [OTHER_SUB]: { username: `${TAG}-bob`, enabled: true, group: "master" },
}
let keycloakDown = false
const keycloak = await import("@/lib/keycloak")
mock.module("@/lib/keycloak", () => ({
  ...keycloak,
  realmAccounts: async () =>
    Object.entries(people).map(([id, p]) => ({
      id,
      username: p.username,
      email: `${p.username}@example.test`,
      attributes: {},
    })),
  labDirectory: async () =>
    new Map(Object.entries(people).map(([id, p]) => [id, { status: p.group }])),
  findKeycloakUser: async (sub: string) => {
    if (keycloakDown) throw new Error("unreachable")
    const p = people[sub]
    return p && { ...p, id: sub, email: `${p.username}@example.test` }
  },
  getKeycloakUserGroupPaths: async (sub: string) => [
    `/lab-member/${people[sub].group}`,
    "/winlab-projects/secret",
  ],
}))
const member = await import("@/lib/auth/member")
mock.module("@/lib/auth/member", () => ({
  ...member,
  isLabMember: async () => true,
}))

type Finished = Record<string, unknown> & { principals: string[] }
let asked: Finished[] = []
/** What the CA does to the certificate before asking back. */
let tamper: (cert: Finished) => Finished = (cert) => cert
mock.module("@/lib/step-ca", () => ({
  agentCaReady: () => !!process.env.SSH_AGENT_CA_KEY,
  signAgentCertificate: async (
    key: { blob: string },
    c: {
      keyId: string
      principals: string[]
      validAfter: number
      validBefore: number
      sourceAddresses: string[]
    }
  ) => {
    const cert = tamper({
      type: "user",
      keyId: c.keyId,
      principals: c.principals,
      publicKey: key.blob,
      validAfter: c.validAfter,
      validBefore: c.validBefore,
      criticalOptions: c.sourceAddresses.length
        ? { "source-address": c.sourceAddresses.join(",") }
        : null,
      extensions: { "permit-pty": "", "permit-port-forwarding": "" },
    })
    asked.push(cert)
    if (!(await ssh.authorizeAgentCertificate(cert))) throw new Error("denied")
    return "signed"
  },
}))

const { db } = await import("@/lib/db")
const { eq, inArray } = await import("drizzle-orm")
const s = await import("@/lib/db/schema")
const { Refusal, runAction } = await import("@/lib/actions/define")
const { RateLimited } = await import("@/lib/refusal")
const keys = await import("@/lib/actions/keys")
const ssh = await import("@/lib/actions/agent-ssh")

const sha = (text: string) => createHash("sha256").update(text).digest("hex")
const wkk = () => `wkk_${randomBytes(32).toString("base64url")}`
const openToken = wkk()
const slug = { open: `${TAG}-open`, closed: `${TAG}-closed` }
const service = { open: "", closed: "" }
let owner = ""
let other = ""
let agentId = ""
let n = 0
const wire = (text: string) => {
  const bytes = Buffer.from(text)
  const length = Buffer.alloc(4)
  length.writeUInt32BE(bytes.length)
  return Buffer.concat([length, bytes])
}
const blob = Buffer.concat([
  wire("ssh-ed25519"),
  Buffer.from([0, 0, 0, 32]),
  randomBytes(32),
]).toString("base64")
const public_key = `ssh-ed25519 ${blob} me@box`

const web = (userId = owner) => ({ userId, via: "web" as const })
const asAgent = () => ({
  userId: owner,
  via: "api" as const,
  agent: "account" as const,
  agentId,
})
const set = (input: object, actor: object = web()) =>
  runAction(ssh.setAgentSsh, actor as never, {
    agent_id: agentId,
    enabled: true,
    ...input,
  })
const issue = (input: object = {}, actor: object = asAgent()) =>
  runAction(ssh.issueSshCertificate, actor as never, { public_key, ...input })
const read = () => runAction(ssh.getAgentSsh, web(), { agent_id: agentId })
const last = async () => (await read()).certificates[0]
async function refused(promise: Promise<unknown>) {
  const error = await promise.then(
    () => null,
    (e: unknown) => e
  )
  expect(error).toBeInstanceOf(Refusal)
  return (error as Error).message
}

beforeAll(async () => {
  if (!url) return
  for (const [sub, p] of Object.entries(people)) {
    const [row] = await db
      .insert(s.user)
      .values({
        name: p.username,
        email: `${p.username}@example.test`,
        emailVerified: true,
        username: p.username,
      } as never)
      .returning({ id: s.user.id })
    await db.insert(s.account).values({
      accountId: sub,
      providerId: "keycloak",
      userId: row.id,
      updatedAt: new Date(),
    } as never)
    if (sub === SUB) owner = row.id
    else other = row.id
  }
  for (const kind of ["open", "closed"] as const) {
    const token = kind === "open" ? openToken : wkk()
    const [row] = await db
      .insert(s.sshServices)
      .values({
        slug: slug[kind],
        name: kind,
        open: kind === "open",
        tokenHash: sha(token),
        prefix: "wkk_",
      })
      .returning({ id: s.sshServices.id })
    service[kind] = row.id
  }
})

// A new agent for each test, so the hourly limit never carries over.
beforeEach(async () => {
  if (!url) return
  asked = []
  tamper = (cert) => cert
  keycloakDown = false
  people[SUB].enabled = true
  people[SUB].group = "master"
  process.env.SSH_AGENT_CA_KEY = "set"
  const [row] = await db
    .insert(s.agents)
    .values({ ownerId: owner, handle: `${TAG}-${++n}`, name: "Agent" })
    .returning({ id: s.agents.id })
  agentId = row.id
})

afterAll(async () => {
  if (!url) return
  await db
    .delete(s.sshServices)
    .where(inArray(s.sshServices.id, Object.values(service)))
  await db.delete(s.user).where(inArray(s.user.id, [owner, other]))
})

const dbTest = test.skipIf(!url)

dbTest(
  "off until the owner turns it on, and the refusal is listed",
  async () => {
    expect((await read()).enabled).toBe(false)
    expect(await refused(issue())).toContain("還沒替這個 agent 開啟")
    expect(await last()).toMatchObject({ status: "refused", reason: "ssh_off" })
    expect(asked).toHaveLength(0)
  }
)

dbTest(
  "a certificate names the agent and its services, never the owner",
  async () => {
    await set({ services: [slug.open], source_addresses: ["203.0.113.7"] })
    const got = await issue()
    expect(got.certificate).toBe("signed")
    expect(got.principals).toEqual([`agent:${TAG}-${n}`, `svc:${slug.open}`])
    expect(got.key_id).toStartWith(`agent:${TAG}-${n} owner:${TAG}-alice id:`)
    expect(got.source_addresses).toEqual(["203.0.113.7/32"])
    const [cert] = asked
    expect(Number(cert.validBefore) - Number(cert.validAfter)).toBe(3600)
    expect(
      Math.abs(Number(cert.validAfter) + 60 - Date.now() / 1000)
    ).toBeLessThan(5)
    const row = await last()
    expect(row.status).toBe("issued")
    expect(got.key_id).toEndWith(row.id)
  }
)

dbTest("only the hours are the agent's to ask, 24 at most", async () => {
  await set({})
  await issue({ hours: 24 })
  expect(Number(asked[0].validBefore) - Number(asked[0].validAfter)).toBe(86400)
  for (const more of [
    { hours: 25 },
    { hours: 0 },
    { principals: ["root"] },
    { services: [slug.open] },
    { source_addresses: [] },
  ])
    await expect(issue(more)).rejects.toThrow()
  expect(asked).toHaveLength(1)
})

dbTest("only the agent's own key gets one", async () => {
  await set({})
  await refused(issue({}, web()))
  await refused(issue({}, { ...web(), via: "api", tokenId: randomUUID() }))
})

dbTest("only the owner, signed in, changes the settings", async () => {
  await refused(set({}, asAgent()))
  await refused(set({}, web(other)))
  await refused(set({}, { ...web(), via: "api", tokenId: randomUUID() }))
  await refused(set({}, { ...web(), via: "mcp", agent: "stanny" }))
  await refused(runAction(ssh.getAgentSsh, web(other), { agent_id: agentId }))
  await refused(set({ services: [slug.closed] }))
  await refused(set({ services: ["no-such-service"] }))
  await refused(set({ source_addresses: ["10.0.0.5/8"] }))
  expect((await read()).enabled).toBe(false)
})

dbTest(
  "a service taken from the owner leaves the next certificate",
  async () => {
    await db
      .insert(s.sshServiceGrants)
      .values({ serviceId: service.closed, userId: owner })
    await set({ services: [slug.closed] })
    expect((await issue()).principals).toContain(`svc:${slug.closed}`)
    await db
      .delete(s.sshServiceGrants)
      .where(eq(s.sshServiceGrants.userId, owner))
    expect((await issue()).principals).toEqual([`agent:${TAG}-${n}`])
  }
)

dbTest("a disabled agent, or one turned off, gets nothing", async () => {
  await set({})
  await db
    .update(s.agents)
    .set({ disabledAt: new Date() })
    .where(eq(s.agents.id, agentId))
  await refused(issue())
  expect((await last()).reason).toBe("disabled")
  await db
    .update(s.agents)
    .set({ disabledAt: null })
    .where(eq(s.agents.id, agentId))
  await set({ enabled: false })
  await refused(issue())
  expect((await last()).reason).toBe("ssh_off")
})

dbTest("an owner who left, asked live", async () => {
  await set({})
  people[SUB].group = "alumni"
  await refused(issue())
  people[SUB].group = "master"
  people[SUB].enabled = false
  await refused(issue())
  expect((await last()).reason).toBe("owner")
  people[SUB].enabled = true
  keycloakDown = true
  await refused(issue())
  expect((await last()).reason).toBe("directory")
  expect(asked).toHaveLength(0)
})

dbTest("a private key, a hardware key and no key are refused", async () => {
  await set({})
  for (const bad of [
    ["-----BEGIN OPENSSH", "PRIVATE KEY-----"].join(" "),
    "hello",
    `command="x" ${public_key}`,
    `sk-ssh-ed25519@openssh.com ${blob}`,
  ])
    await refused(issue({ public_key: bad }))
  expect((await last()).reason).toBe("public_key")
})

dbTest("without the CA's key it refuses, and breaks nothing", async () => {
  await set({})
  delete process.env.SSH_AGENT_CA_KEY
  await refused(issue())
  expect((await last()).reason).toBe("not_ready")
})

dbTest("the CA is told no for anything but what was asked", async () => {
  await set({ source_addresses: ["10.0.0.0/8"] })
  const changes: ((cert: Finished) => Finished)[] = [
    (c) => ({ ...c, principals: [...c.principals, "root"] }),
    (c) => ({ ...c, principals: [`${TAG}-alice`] }),
    (c) => ({ ...c, type: "host" }),
    (c) => ({ ...c, publicKey: Buffer.from("other").toString("base64") }),
    (c) => ({ ...c, validBefore: Number(c.validBefore) + 1 }),
    (c) => ({ ...c, validAfter: Number(c.validAfter) + 86400 }),
    (c) => ({ ...c, criticalOptions: null }),
    (c) => ({ ...c, criticalOptions: { "source-address": "0.0.0.0/0" } }),
    (c) => ({ ...c, extensions: { "permit-agent-forwarding": "" } }),
    (c) => ({ ...c, keyId: String(c.keyId).replace("alice", "bob") }),
    (c) => ({ ...c, keyId: `agent:x owner:y id:${randomUUID()}` }),
    (c) => ({ ...c, keyId: `${TAG}-alice@example.test` }),
  ]
  for (const change of changes) {
    tamper = change
    await refused(issue())
    expect(await last()).toMatchObject({ status: "refused", reason: "ca" })
  }
  for (const junk of [undefined, null, {}, "x", { sshCertificate: 1 }])
    expect(await ssh.authorizeAgentCertificate(junk)).toBe(false)
})

dbTest("the CA is told yes once, and not after a minute", async () => {
  await set({})
  await issue()
  expect(await ssh.authorizeAgentCertificate(asked[0])).toBe(false)
  // The same certificate, on record again but old.
  const { id } = await last()
  const again = (at: Date) =>
    db
      .update(s.agentSshCertificates)
      .set({
        status: "pending",
        at,
        publicKeyHash: createHash("sha256")
          .update(blob, "base64")
          .digest("hex"),
      })
      .where(eq(s.agentSshCertificates.id, id))
  await again(new Date(Date.now() - 61_000))
  expect(await ssh.authorizeAgentCertificate(asked[0])).toBe(false)
  await again(new Date())
  const answers = await Promise.all(
    Array.from({ length: 5 }, () => ssh.authorizeAgentCertificate(asked[0]))
  )
  expect(answers.filter(Boolean)).toHaveLength(1)
})

dbTest("30 requests an hour", async () => {
  await db.insert(s.agentSshCertificates).values(
    Array.from({ length: 30 }, () => ({
      agentId,
      status: "refused",
      services: [],
      sourceAddresses: [],
    }))
  )
  await expect(issue()).rejects.toBeInstanceOf(RateLimited)
})

dbTest("a revoked key's try is on the owner's list", async () => {
  const token = `wag_${randomBytes(32).toString("base64url")}`
  await db.insert(s.agentKeys).values({
    agentId,
    name: "old",
    tokenHash: sha(token),
    prefix: "wag_",
    revokedAt: new Date(),
  })
  await ssh.recordRefusedKey(token)
  expect(await last()).toMatchObject({
    status: "refused",
    reason: "key_revoked",
  })
  await ssh.recordRefusedKey(`wag_${randomBytes(32).toString("base64url")}`)
  expect((await read()).certificates).toHaveLength(1)
})

dbTest("a service's list names the agents that are on for it", async () => {
  const agents = async () => {
    const list = await keys.readServiceKeys(openToken, slug.open)
    if ("refused" in list) throw new Error("refused")
    expect(list.certified).toEqual(
      expect.arrayContaining(
        people[SUB].group === "master" ? [`${TAG}-alice`] : []
      )
    )
    return list.agents
  }
  const me = `agent:${TAG}-${n}`
  expect(await agents()).not.toContain(me)
  await set({ services: [slug.open] })
  expect(await agents()).toContain(me)
  await set({ services: [] })
  expect(await agents()).not.toContain(me)
  await set({ services: [slug.open] })
  people[SUB].group = "alumni"
  expect(await agents()).not.toContain(me)
  people[SUB].group = "master"
  await db
    .update(s.agents)
    .set({ disabledAt: new Date() })
    .where(eq(s.agents.id, agentId))
  expect(await agents()).not.toContain(me)
})

dbTest("a service asks which agent a handle names", async () => {
  const { GET } =
    await import("@/app/api/ssh-keys/services/[service]/agents/[handle]/route")
  const ask = async (handle: string, token = openToken, name = slug.open) => {
    const response = await GET(
      new Request("https://portal.test/", {
        headers: { authorization: `Bearer ${token}` },
      }),
      { params: Promise.resolve({ service: name, handle }) }
    )
    return { status: response.status, body: await response.json() }
  }
  const handle = `${TAG}-${n}`
  const mine = { id: agentId, handle }
  expect(await ask(handle)).toEqual({
    status: 200,
    body: { agent: { ...mine, disabled: false } },
  })
  // A disabled agent keeps its handle.
  await db
    .update(s.agents)
    .set({ disabledAt: new Date() })
    .where(eq(s.agents.id, agentId))
  expect((await ask(handle)).body.agent).toEqual({ ...mine, disabled: true })
  expect(await ask(`${TAG}-nobody`)).toEqual({
    status: 200,
    body: { agent: null },
  })
  expect((await ask(handle, wkk())).status).toBe(401)
  expect((await ask(handle, openToken, slug.closed)).status).toBe(403)
})

dbTest("members' own certificates are as before", async () => {
  const email = `${TAG}-alice@example.test`
  const got = await keys.readCertificatePrincipals(email, { forCA: true })
  expect(got).toMatchObject({
    member: true,
    username: `${TAG}-alice`,
    projects: ["secret"],
  })
  expect((got as { services: string[] }).services).toContain(slug.open)
  people[SUB].group = "alumni"
  expect(await keys.readCertificatePrincipals(email)).toEqual({ member: false })
  people[SUB].enabled = false
  expect(await keys.readCertificatePrincipals(email)).toEqual({ member: false })
})

dbTest("the members' webhook refuses an agent's name", async () => {
  const { POST } = await import("@/app/api/ssh-ca/authorize/route")
  const now = Math.floor(Date.now() / 1000)
  const allow = async (keyId: string, principals: string[]) => {
    const response = await POST(
      new Request("https://portal.test/api/ssh-ca/authorize", {
        method: "POST",
        body: JSON.stringify({
          sshCertificate: {
            type: "user",
            keyId,
            principals,
            validAfter: now,
            validBefore: now + 3600,
          },
        }),
      })
    )
    return ((await response.json()) as { allow?: boolean }).allow === true
  }
  const email = `${TAG}-alice@example.test`
  const me = `agent:${TAG}-${n}`
  await set({ services: [slug.open] })
  expect(await allow(email, [`${TAG}-alice`])).toBe(true)
  expect(await allow(email, [`${TAG}-alice`, me])).toBe(false)
  expect(await allow(email, [me])).toBe(false)
  expect(await allow(`${me} owner:${TAG}-alice id:x`, [me])).toBe(false)
})
