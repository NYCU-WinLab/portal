import { afterAll, beforeAll, beforeEach, expect, mock, test } from "bun:test"
import { randomBytes } from "node:crypto"

// A webhook per agent (issue 528) against a real, migrated Postgres named
// by INBOX_TEST_DATABASE_URL; skipped without one. Keycloak is stubbed and
// so is delivery, which records what would be posted and the secret it is
// signed with. Made-up members only.
const url = process.env.INBOX_TEST_DATABASE_URL
if (url) process.env.DATABASE_URL = url
process.env.BETTER_AUTH_SECRET ??= "test-secret-test-secret-test-secret"

const TAG = `aw${randomBytes(3).toString("hex")}`
const u = (key: string) => `${TAG}-${key}`
const KEYS = ["alice", "bob"]
type Posted = { url: string; secret: string; event: Record<string, unknown> }
let posted: Posted[] = []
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
    isLabMemberNow: async () => true,
  }))
  const hook = await import("@/lib/inbox-webhook")
  mock.module("@/lib/inbox-webhook", () => ({
    ...hook,
    deliver: async (to: string, event: { body: string }, secret: string) => {
      // Only this file's webhooks: the database may hold others.
      if (!to.includes(TAG)) return { ok: false, error: "not this test" }
      posted.push({ url: to, secret, event: JSON.parse(event.body) })
      return { ok: true }
    },
  }))
}

const { db } = await import("@/lib/db")
const { inArray } = await import("drizzle-orm")
const schema = await import("@/lib/db/schema")
const { Refusal, runAction } = await import("@/lib/actions/define")
const ch = await import("@/lib/actions/chat")
const ag = await import("@/lib/actions/agents")
const aw = await import("@/lib/actions/agent-webhooks")
const ib = await import("@/lib/actions/inbox")
const ev = await import("@/lib/actions/inbox-events")
const nt = await import("@/lib/actions/agent-notices")

type Actor = {
  userId: string
  via: "web" | "mcp" | "api"
  agent?: "account"
  agentId?: string
}
type Agent = { id: string; handle: string }
const web: Record<string, Actor> = {}
let hooked: Agent
let plain: Agent
let secret = ""
const hookUrl = `https://${TAG}.example.com/agent`
const run = <O>(action: unknown, actor: Actor, input: unknown) =>
  runAction(action as never, actor, input) as Promise<O>
async function refused(promise: Promise<unknown>) {
  const error = await promise.then(
    () => null,
    (e: unknown) => e
  )
  expect(error).toBeInstanceOf(Refusal)
}
const say = (channel_id: string, body: string) =>
  run<{ message_id: string }>(ch.sendChatMessage, web.alice, {
    channel_id,
    body,
  })
const room = (members: string[]) =>
  run<{ id: string }>(ch.createChannel, web.alice, {
    kind: "private",
    name: `${TAG} ${randomBytes(2).toString("hex")}`,
    members,
  })
const sentTypes = async () => {
  await ev.sendWebhooks()
  return posted.map((p) => p.event.type)
}

beforeAll(async () => {
  if (!url) return
  for (const key of KEYS) {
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
  // alice may assign tasks to anyone (no project groups in this test).
  await db
    .insert(schema.admins)
    .values({ userId: web.alice.userId, app: "portal" })
  // bob's first agent is his primary: it sits in his direct messages.
  hooked = await run<Agent>(ag.createAgent, web.bob, {
    handle: `${TAG}hook`,
    name: "hook",
  })
  plain = await run<Agent>(ag.createAgent, web.bob, {
    handle: `${TAG}plain`,
    name: "plain",
  })
  const set = await run<{ secret: string }>(aw.setAgentWebhook, web.bob, {
    agent_id: hooked.id,
    url: hookUrl,
  })
  secret = set.secret
})

beforeEach(() => {
  posted = []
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
  "each notice type is posted with the agent's secret, as the agent reads it",
  async () => {
    const { channel_id } = await run<{ channel_id: string }>(
      ch.openDm,
      web.alice,
      { with: u("bob") }
    )
    await say(channel_id, "dm to the owner")
    const c = await room([u("bob")])
    await say(c.id, `@${u("bob")} a mention`)
    await say(c.id, `@${hooked.handle} the agent`)
    await run(ib.createTask, web.alice, {
      to: [u("bob")],
      subject: "review",
      body: "please review",
      channel_id: c.id,
    })
    const own = await run<{ channel_id: string }>(ch.openDm, web.alice, {
      with: `@${hooked.handle}`,
    })
    await say(own.channel_id, "dm to the agent")
    const notice = await say(c.id, "an announcement")
    await nt.queueAnnouncementNotices(
      db,
      { channelId: c.id, messageId: notice.message_id },
      web.alice.userId,
      [web.bob.userId]
    )
    await run(aw.pingAgentWebhook, web.bob, { agent_id: hooked.id })

    expect(await sentTypes()).toEqual([
      "owner.direct_message",
      "owner.mentioned",
      "agent.mentioned",
      "owner.task.assigned",
      "agent.direct_message",
      "owner.announcement",
      "inbox.test",
    ])
    expect(new Set(posted.map((p) => p.url))).toEqual(new Set([hookUrl]))
    expect(new Set(posted.map((p) => p.secret))).toEqual(new Set([secret]))
    const read = await ev.eventsAfter({ agentId: hooked.id }, 0, 100, {
      notices: true,
    })
    expect(posted.slice(0, -1).map((p) => p.event)).toEqual(
      JSON.parse(JSON.stringify(read))
    )
    // The other agent heard the same, and nothing was posted for it.
    const other = await ev.eventsAfter({ agentId: plain.id }, 0, 100, {
      notices: true,
    })
    expect(other.length).toBeGreaterThan(0)
    // Nothing is sent twice.
    posted = []
    expect(await sentTypes()).toEqual([])
  }
)

test.skipIf(!url)(
  "a message in the agent's channel that is no notice is not posted",
  async () => {
    const c = await room([u("bob"), `@${hooked.handle}`])
    await say(c.id, "just talking")
    expect(await sentTypes()).toEqual([])
  }
)

test.skipIf(!url)(
  "a notice switched off waits until it is switched on again",
  async () => {
    const c = await room([u("bob")])
    await say(c.id, `@${u("bob")} queued`)
    await run(nt.setAgentNoticeSettings, web.bob, { mentions: false })
    expect(await sentTypes()).toEqual([])
    await run(nt.setAgentNoticeSettings, web.bob, { mentions: true })
    expect(await sentTypes()).toEqual(["owner.mentioned"])
  }
)

test.skipIf(!url)(
  "nothing is posted for a disabled agent or an owner who left",
  async () => {
    await run(aw.pingAgentWebhook, web.bob, { agent_id: hooked.id })
    left.add(web.bob.userId)
    expect(await sentTypes()).toEqual([])
    left.delete(web.bob.userId)
    await run(ag.disableAgent, web.bob, { agent_id: hooked.id })
    // Due at once again, past the lease of the run above.
    await db
      .update(schema.inboxWebhooks)
      .set({ nextAttemptAt: new Date(0) })
      .where(inArray(schema.inboxWebhooks.agentId, [hooked.id]))
    expect(await sentTypes()).toEqual([])
    await run(ag.disableAgent, web.bob, {
      agent_id: hooked.id,
      disabled: false,
    })
    await db
      .update(schema.inboxWebhooks)
      .set({ nextAttemptAt: new Date(0) })
      .where(inArray(schema.inboxWebhooks.agentId, [hooked.id]))
    expect(await sentTypes()).toEqual(["inbox.test"])
  }
)

test.skipIf(!url)(
  "only the owner sets it, never an agent; removed, it is silent",
  async () => {
    const input = { agent_id: hooked.id, url: "https://evil.example.com/x" }
    await refused(run(aw.setAgentWebhook, web.alice, input))
    await refused(
      run(
        aw.setAgentWebhook,
        { ...web.bob, via: "api", agent: "account", agentId: hooked.id },
        input
      )
    )
    await refused(
      run(aw.setAgentWebhook, web.bob, {
        agent_id: hooked.id,
        url: "http://example.com/x",
      })
    )
    // Saving again keeps the secret; rotating changes it.
    const again = { agent_id: hooked.id, url: hookUrl }
    const same = await run<{ secret: string }>(
      aw.setAgentWebhook,
      web.bob,
      again
    )
    expect(same.secret).toBe(secret)
    const next = await run<{ secret: string }>(aw.setAgentWebhook, web.bob, {
      ...again,
      rotate_secret: true,
    })
    expect(next.secret).not.toBe(secret)
    const mine = async () =>
      (
        await run<{
          agents: { id: string; webhook: { url: string } | null }[]
        }>(ag.listMyAgents, web.bob, {})
      ).agents.map((a) => a.webhook?.url ?? null)
    expect(await mine()).toEqual([hookUrl, null])
    await run(aw.removeAgentWebhook, web.bob, { agent_id: hooked.id })
    expect(await mine()).toEqual([null, null])
    await run(aw.pingAgentWebhook, web.bob, { agent_id: hooked.id })
    expect(await sentTypes()).toEqual([])
  }
)
