import { afterAll, beforeAll, expect, mock, test } from "bun:test"
import { randomBytes } from "node:crypto"

// Agent accounts and their rights (issue 497) against a real, migrated
// Postgres named by INBOX_TEST_DATABASE_URL; skipped without one. Keycloak
// is stubbed: members in `left` are no longer lab members.
const url = process.env.INBOX_TEST_DATABASE_URL
if (url) process.env.DATABASE_URL = url

const TAG = `agtest${randomBytes(3).toString("hex")}`
const u = (key: string) => `${TAG}-${key}`
const left = new Set<string>()

if (url) {
  const keycloak = await import("@/lib/keycloak")
  mock.module("@/lib/keycloak", () => ({
    ...keycloak,
    realmAccounts: async () => [],
    systemAccountIds: async () => new Set<string>(),
    projectGroups: async () => [],
  }))
  const auth = await import("@/lib/auth/member")
  mock.module("@/lib/auth/member", () => ({
    ...auth,
    isLabMember: async (id: string) => !left.has(id),
    isLabMemberNow: async (id: string) => !left.has(id),
  }))
  // Routes are called without a browser session.
  process.env.BETTER_AUTH_URL ??= "http://localhost:3000"
  mock.module("@/lib/auth/session", () => ({ getSession: async () => null }))
}

const { db } = await import("@/lib/db")
const { inArray } = await import("drizzle-orm")
const schema = await import("@/lib/db/schema")
const { AGENT_ACTIONS, Refusal, runAction } =
  await import("@/lib/actions/define")
const ag = await import("@/lib/actions/agents")
const { checkApiKey } = await import("@/lib/actions/api-keys")
const { isAdmin, adminAppsOf } = await import("@/lib/actions/authz")
const { actions } = await import("@/lib/actions/registry")
const { authenticate } = await import("@/lib/api-key-http")

type Actor = {
  userId: string
  via: "web" | "mcp" | "api"
  agent?: "account"
  agentId?: string
}
const web: Record<string, Actor> = {}
const run = <O>(action: unknown, actor: Actor, input: unknown) =>
  runAction(action as never, actor, input) as Promise<O>
async function refused(promise: Promise<unknown>, text?: string) {
  const error = await promise.then(
    () => null,
    (e: unknown) => e
  )
  expect(error).toBeInstanceOf(Refusal)
  if (text) expect(String(error)).toContain(text)
}

type Agent = { id: string; handle: string; disabled: boolean; label: string }
type Key = { id: string; token: string }

async function makeAgent(owner: string, handle: string) {
  const agent = await run<Agent>(ag.createAgent, web[owner], {
    handle: `${TAG}${handle}`,
    name: handle,
  })
  const key = await run<Key>(ag.createAgentKey, web[owner], {
    agent_id: agent.id,
    name: "test",
  })
  const actor: Actor = {
    userId: web[owner].userId,
    via: "api",
    agent: "account",
    agentId: agent.id,
  }
  return { agent, key, actor }
}

beforeAll(async () => {
  if (!url) return
  for (const key of ["alice", "bob", "carol"]) {
    const [row] = await db
      .insert(schema.user)
      .values({
        name: `${TAG}${key}`,
        username: u(key),
        email: `${key}@${TAG}.test`,
        emailVerified: true,
      })
      .returning({ id: schema.user.id })
    web[key] = { userId: row.id, via: "web" }
  }
  // alice is a portal admin: her agent must still never be one.
  await db
    .insert(schema.admins)
    .values({ userId: web.alice.userId, app: "portal" })
})

afterAll(async () => {
  if (!url) return
  await db.delete(schema.user).where(
    inArray(
      schema.user.id,
      Object.values(web).map((p) => p.userId)
    )
  )
})

test.skipIf(!url)(
  "a member makes an agent and a key that acts as the agent",
  async () => {
    const { agent, key } = await makeAgent("alice", "kilo")
    expect(agent.label).toBe(`kilo(${TAG}alice 的 agent)`)
    expect(key.token).toMatch(/^wag_[A-Za-z0-9_-]{43}$/)
    const check = await checkApiKey(key.token)
    expect(check).toMatchObject({
      ok: true,
      userId: web.alice.userId,
      agent: "account",
      agentId: agent.id,
      apps: ["chat"],
    })
    // Agent keys are not the member's API keys.
    const { keys } = await run<{ keys: unknown[] }>(
      (await import("@/lib/actions/api-keys")).listApiKeys,
      web.alice,
      {}
    )
    expect(keys).toEqual([])
  }
)

test.skipIf(!url)(
  "an agent is never an admin, even its admin owner's",
  async () => {
    const { actor } = await makeAgent("alice", "adm")
    expect(await isAdmin(web.alice as never, "portal")).toBe(true)
    expect(await isAdmin(actor as never, "portal")).toBe(false)
    expect((await adminAppsOf(actor as never)).size).toBe(0)
  }
)

test.skipIf(!url)(
  "an agent may run no action outside AGENT_ACTIONS",
  async () => {
    const { actor } = await makeAgent("bob", "gate")
    const outside = actions.filter((a) => !AGENT_ACTIONS.has(a.name))
    expect(outside.length).toBeGreaterThan(250)
    for (const action of outside)
      await refused(run(action, actor, {}), "agent 帳號不能用這個動作")
    // Through every channel, not only the registry: the owner's inbox, keys
    // and agents are out of reach.
    const names = outside.map((a) => a.name)
    for (const name of [
      "list_my_inbox",
      "get_inbox_thread",
      "send_message",
      "whoami",
      "open_door",
      "create_agent_key",
      "create_agent",
      "grant_admin",
    ])
      expect(names).toContain(name)
  }
)

test.skipIf(!url)("agent keys work only on routes that opted in", async () => {
  const { key } = await makeAgent("bob", "routes")
  const req = () =>
    new Request("https://portal.test/api/x", {
      headers: { authorization: `Bearer ${key.token}` },
    })
  const plain = await authenticate(req())
  expect(plain).toBeInstanceOf(Response)
  expect((plain as Response).status).toBe(403)
  const opted = await authenticate(req(), { agents: true })
  expect(opted).not.toBeInstanceOf(Response)
  expect(opted).toMatchObject({ agent: "account", apps: new Set(["chat"]) })
  // The lab-wide change stream did not opt in.
  const changes = await import("@/app/api/events/route")
  expect((await changes.GET(req())).status).toBe(403)
  // The inbox stream did: the agent reads its own events there.
  const { GET } = await import("@/app/api/inbox/stream/route")
  const abort = new AbortController()
  const stream = await GET(
    new Request("https://portal.test/api/inbox/stream", {
      headers: { authorization: `Bearer ${key.token}` },
      signal: abort.signal,
    })
  )
  expect(stream.status).toBe(200)
  expect(stream.headers.get("content-type")).toBe("text/event-stream")
  abort.abort()
})

test.skipIf(!url)(
  "a member key reads chat on the inbox stream only with the chat app",
  async () => {
    const { createApiKey } = await import("@/lib/actions/api-keys")
    const { GET } = await import("@/app/api/inbox/stream/route")
    const open = async (token: string, query: string) => {
      const abort = new AbortController()
      const res = await GET(
        new Request(`https://portal.test/api/inbox/stream${query}`, {
          headers: { authorization: `Bearer ${token}` },
          signal: abort.signal,
        })
      )
      abort.abort()
      return res
    }
    const inboxOnly = await run<{ token: string }>(createApiKey, web.carol, {
      name: "inbox only",
      apps: ["inbox"],
    })
    expect((await open(inboxOnly.token, "")).status).toBe(200)
    const refused = await open(inboxOnly.token, "?chat=1")
    expect(refused.status).toBe(403)
    expect(await refused.text()).toContain("chat")
    const both = await run<{ token: string }>(createApiKey, web.carol, {
      name: "inbox and chat",
      apps: ["inbox", "chat"],
    })
    expect((await open(both.token, "?chat=1")).status).toBe(200)
  }
)

test.skipIf(!url)(
  "a disabled agent, a revoked key and an owner who left all stop the key",
  async () => {
    const a = await makeAgent("carol", "stop")
    await run(ag.disableAgent, web.carol, { agent_id: a.agent.id })
    expect(await checkApiKey(a.key.token)).toMatchObject({
      ok: false,
      status: 403,
    })
    await run(ag.disableAgent, web.carol, {
      agent_id: a.agent.id,
      disabled: false,
    })
    expect(await checkApiKey(a.key.token)).toMatchObject({ ok: true })

    await run(ag.revokeAgentKey, web.carol, { id: a.key.id })
    expect(await checkApiKey(a.key.token)).toMatchObject({
      ok: false,
      status: 401,
    })

    const b = await makeAgent("carol", "left")
    left.add(web.carol.userId)
    try {
      expect(await checkApiKey(b.key.token)).toMatchObject({
        ok: false,
        status: 403,
      })
    } finally {
      left.delete(web.carol.userId)
    }
    // Leaving disabled the agent for good, until someone enables it.
    expect(await checkApiKey(b.key.token)).toMatchObject({
      ok: false,
      status: 403,
    })
  }
)

test.skipIf(!url)(
  "only the owner manages an agent; an admin may stop it",
  async () => {
    const { agent, key } = await makeAgent("bob", "mine")
    await refused(
      run(ag.updateAgent, web.carol, { agent_id: agent.id, name: "x" })
    )
    await refused(run(ag.disableAgent, web.carol, { agent_id: agent.id }))
    await refused(
      run(ag.createAgentKey, web.carol, { agent_id: agent.id, name: "x" })
    )
    await refused(run(ag.revokeAgentKey, web.carol, { id: key.id }))
    const stopped = await run<Agent>(ag.disableAgent, web.alice, {
      agent_id: agent.id,
    })
    expect(stopped.disabled).toBe(true)
    await refused(
      run(ag.createAgentKey, web.bob, { agent_id: agent.id, name: "x" }),
      "已停用"
    )
  }
)

test.skipIf(!url)(
  "a handle is unique and never a member's account",
  async () => {
    await makeAgent("alice", "uniq")
    await refused(
      run(ag.createAgent, web.bob, { handle: `${TAG}uniq`, name: "x" }),
      "已經有人用了"
    )
    await refused(
      run(ag.createAgent, web.bob, { handle: u("carol"), name: "x" }),
      "是成員的帳號"
    )
  }
)
