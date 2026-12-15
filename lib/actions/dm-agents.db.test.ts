import { afterAll, beforeAll, expect, mock, test } from "bun:test"
import { randomBytes } from "node:crypto"

// Each member's primary agent in their direct messages (issue 515) against
// a real, migrated Postgres named by INBOX_TEST_DATABASE_URL; skipped
// without one. Keycloak is stubbed. Made-up members only.
const url = process.env.INBOX_TEST_DATABASE_URL
if (url) process.env.DATABASE_URL = url

const TAG = `dm${randomBytes(3).toString("hex")}`
const u = (key: string) => `${TAG}-${key}`
const KEYS = ["alice", "bob", "carol", "dave"]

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
    isLabMember: async () => true,
    isLabMemberNow: async () => true,
  }))
}

const { db } = await import("@/lib/db")
const { eq, inArray } = await import("drizzle-orm")
const schema = await import("@/lib/db/schema")
const { Refusal, runAction } = await import("@/lib/actions/define")
const ch = await import("@/lib/actions/chat")
const ag = await import("@/lib/actions/agents")
const search = await import("@/lib/actions/chat-search")
const ev = await import("@/lib/actions/inbox-events")
const inbox = await import("@/lib/actions/inbox")

type Actor = {
  userId: string
  via: "web" | "mcp" | "api"
  agent?: "account"
  agentId?: string
}
type Bot = { id: string; handle: string; primary: boolean; actor: Actor }
const web: Record<string, Actor> = {}
const run = <O>(action: unknown, actor: Actor, input: unknown) =>
  runAction(action as never, actor, input) as Promise<O>
async function refused(promise: Promise<unknown>) {
  const error = await promise.then(
    () => null,
    (e: unknown) => e
  )
  expect(error).toBeInstanceOf(Refusal)
}
async function makeBot(owner: string, name: string): Promise<Bot> {
  const a = await run<{ id: string; handle: string; primary: boolean }>(
    ag.createAgent,
    web[owner],
    { handle: `${TAG}${name}`, name }
  )
  return {
    ...a,
    actor: {
      userId: web[owner].userId,
      via: "api",
      agent: "account",
      agentId: a.id,
    },
  }
}
const dm = async (from: string, to: string) =>
  (
    await run<{ channel_id: string }>(ch.openDm, web[from], {
      with: to.startsWith("@") ? to : u(to),
    })
  ).channel_id
const say = (actor: Actor, channel_id: string, body: string) =>
  run<{ message_id: string }>(ch.sendChatMessage, actor, { channel_id, body })
type Channel = {
  name: string
  members: { kind: string; id: string; name: string; note: string | null }[]
}
const parties = async (channel_id: string, as: Actor) =>
  (await run<Channel>(ch.getChannel, as, { channel_id })).members
    .map((m) => m.id)
    .sort()
const allEvents = async () =>
  (
    await db
      .select({ id: schema.inboxEvents.id })
      .from(schema.inboxEvents)
      .where(
        inArray(
          schema.inboxEvents.userId,
          Object.values(web).map((w) => w.userId)
        )
      )
  ).length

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

const bots: Record<string, Bot> = {}

test.skipIf(!url)(
  "a dm holds both members and each one's primary agent",
  async () => {
    // dave's dm with carol exists before either has an agent.
    const old = await dm("carol", "dave")
    await say(web.carol, old, "from before the agent")
    const before = await allEvents()
    for (const k of KEYS) bots[k] = await makeBot(k, k.slice(0, 3))
    // The first agent is primary, and joining notified nobody.
    expect(bots.alice.primary).toBe(true)
    expect(await allEvents()).toBe(before)
    expect(await parties(old, web.carol)).toEqual(
      [web.carol.userId, web.dave.userId, bots.carol.id, bots.dave.id].sort()
    )
    // It reads the history of its owner's conversation.
    const read = await run<{ messages: { body: string }[] }>(
      ch.listMessages,
      bots.dave.actor,
      { channel_id: old }
    )
    expect(read.messages.map((m) => m.body)).toEqual(["from before the agent"])
    // A new dm gets them too, and is still named for the other member.
    const c = await dm("alice", "bob")
    expect(await parties(c, web.alice)).toEqual(
      [web.alice.userId, web.bob.userId, bots.alice.id, bots.bob.id].sort()
    )
    const seen = await run<Channel>(ch.getChannel, web.alice, { channel_id: c })
    expect(seen.name).toBe(`${TAG}bob`)
    const asBot = await run<Channel>(ch.getChannel, bots.alice.actor, {
      channel_id: c,
    })
    expect(asBot.name).toBe(`${TAG}bob`)
  }
)

test.skipIf(!url)("no agent is ever added to a dm's name", async () => {
  const c = await dm("alice", "bob")
  await say(web.bob, c, "nameprobe")
  const name = `${TAG}bob`
  expect(
    await run<Channel>(ch.getChannel, web.alice, { channel_id: c })
  ).toMatchObject({ name })
  const list = await run<{ channels: { id: string; name: string }[] }>(
    ch.listChannels,
    web.alice,
    {}
  )
  expect(list.channels.find((x) => x.id === c)?.name).toBe(name)
  const found = await run<{
    messages: { channel_id: string; channel: string }[]
  }>(search.searchMessages, web.alice, { query: "nameprobe" })
  expect(found.messages.find((x) => x.channel_id === c)?.channel).toBe(name)
})

test.skipIf(!url)(
  "the other's message reaches an agent as its owner's dm, and it answers as itself",
  async () => {
    const c = await dm("alice", "bob")
    const m = await say(web.bob, c, "hi alice")
    const heard = (await ev.eventsAfter({ agentId: bots.alice.id }, 0, 500))
      .filter((e) => e.chat?.message_id === m.message_id)
      .map((e) => e.type)
      .sort()
    expect(heard).toEqual(["chat.message.created", "owner.direct_message"])
    const own = (await ev.eventsAfter({ agentId: bots.bob.id }, 0, 500))
      .filter((e) => e.chat?.message_id === m.message_id)
      .map((e) => e.type)
    expect(own).toEqual(["chat.message.created"])
    const reply = await say(bots.alice.actor, c, "alice's agent here")
    const msgs = await run<{
      messages: { id: string; author: { kind: string; id: string } }[]
    }>(ch.listMessages, web.bob, { channel_id: c })
    expect(
      msgs.messages.find((x) => x.id === reply.message_id)?.author
    ).toEqual(expect.objectContaining({ kind: "agent", id: bots.alice.id }))
  }
)

test.skipIf(!url)(
  "a member takes out only their own agent, from one dm or from all",
  async () => {
    const c = await dm("alice", "bob")
    await refused(
      run(ch.removeChannelMember, web.bob, {
        channel_id: c,
        member: `@${bots.alice.handle}`,
      })
    )
    await run(ch.removeChannelMember, web.alice, {
      channel_id: c,
      member: `@${bots.alice.handle}`,
    })
    await refused(run(ch.listMessages, bots.alice.actor, { channel_id: c }))
    // Another primary: the old one leaves every dm, the new one joins.
    const second = await makeBot("bob", "two")
    expect(second.primary).toBe(false)
    const other = await dm("bob", "carol")
    expect(await parties(other, web.bob)).toContain(bots.bob.id)
    await run(ag.setPrimaryAgent, web.bob, { agent_id: second.id })
    expect(await parties(other, web.bob)).toContain(second.id)
    expect(await parties(other, web.bob)).not.toContain(bots.bob.id)
    await run(ag.setPrimaryAgent, web.bob, { agent_id: null })
    expect(await parties(other, web.bob)).not.toContain(second.id)
    const [row] = await db
      .select({ primary: schema.agents.isPrimary })
      .from(schema.agents)
      .where(eq(schema.agents.id, second.id))
    expect(row.primary).toBe(false)
    // Only the owner sets it, and never an agent.
    await refused(run(ag.setPrimaryAgent, web.alice, { agent_id: second.id }))
    await refused(
      run(ag.setPrimaryAgent, second.actor, { agent_id: second.id })
    )
  }
)

test.skipIf(!url)(
  "a dm opened with an agent: its owner is not in it, it hears it as its own",
  async () => {
    const c = await dm("carol", `@${bots.alice.handle}`)
    const ids = await parties(c, web.carol)
    expect(ids).toEqual([web.carol.userId, bots.alice.id, bots.carol.id].sort())
    expect(ids).not.toContain(web.alice.userId)
    const seen = await run<Channel>(ch.getChannel, web.carol, { channel_id: c })
    const peer = seen.members.find((m) => m.id === bots.alice.id)!
    expect(seen.name).toBe(peer.name)
    expect(peer.note).toBe(`${TAG}alice 的 agent`)
    const m = await say(web.carol, c, "hello agent")
    const types = (await ev.eventsAfter({ agentId: bots.alice.id }, 0, 500))
      .filter((e) => e.chat?.message_id === m.message_id)
      .map((e) => e.type)
      .sort()
    expect(types).toEqual(["agent.direct_message", "chat.message.created"])
  }
)

test.skipIf(!url)(
  "a post moved to the agent keeps its thread, reading state and inbox entry",
  async () => {
    const mcp: Actor = { ...web.alice, via: "mcp" }
    const { thread_id } = await run<{ thread_id: string }>(
      inbox.sendMessage,
      mcp,
      { to: [u("dave")], subject: "moved", body: "by alice's agent" }
    )
    type Entry = { id: string; from: { id: string } | null; unread: boolean }
    const entry = async (as: Actor) =>
      (await run<{ threads: Entry[] }>(inbox.listMyInbox, as, {})).threads.find(
        (t) => t.id === thread_id
      )
    expect(await entry(web.alice)).toMatchObject({
      from: { id: web.alice.userId },
    })
    await run(inbox.markInboxRead, web.alice, { thread_id })
    await run(inbox.markInboxRead, web.dave, { thread_id })
    const before = await allEvents()
    await db
      .update(schema.chatMessages)
      .set({ authorUserId: null, authorAgentId: bots.alice.id })
      .where(eq(schema.chatMessages.id, thread_id))
    for (const as of [web.alice, web.dave]) {
      expect(await entry(as)).toMatchObject({
        from: { id: bots.alice.id },
        unread: false,
      })
      const read = await run<{ posts: { author: unknown; body: string }[] }>(
        inbox.getInboxThread,
        as,
        { thread_id }
      )
      expect(read.posts).toMatchObject([
        { author: { id: bots.alice.id }, body: "by alice's agent" },
      ])
    }
    expect(await allEvents()).toBe(before)
  }
)

test.skipIf(!url)(
  "an agent that registers itself is primary when it is the only one working",
  async () => {
    const [row] = await db
      .insert(schema.user)
      .values({
        name: `${TAG}erin`,
        username: u("erin"),
        email: `erin@${TAG}.test`,
        emailVerified: true,
      })
      .returning({ id: schema.user.id })
    web.erin = { userId: row.id, via: "web" }
    const c = await dm("erin", "alice")
    type Made = {
      agent: { id: string; primary: boolean }
      commands: Record<string, string>
    }
    const register = (handle: string) =>
      run<Made>(ag.registerAgent, web.erin, { handle: `${TAG}${handle}` })
    const first = await register("e1")
    expect(first.agent.primary).toBe(true)
    expect(await parties(c, web.erin)).toContain(first.agent.id)
    const code = /wac_[\w-]+/.exec(JSON.stringify(first.commands))![0]
    const claimed = await ag.claimAgentRegistration(code)
    expect(claimed.ok).toBe(true)
    // Taken out of all dms by its owner: another agent does not walk in.
    await run(ag.setPrimaryAgent, web.erin, { agent_id: null })
    const second = await register("e2")
    expect(second.agent.primary).toBe(false)
    expect(await parties(c, web.erin)).not.toContain(second.agent.id)
    // A stopped primary is not shown, and the next one takes its place.
    await run(ag.setPrimaryAgent, web.erin, { agent_id: second.agent.id })
    for (const a of [first, second])
      await run(ag.disableAgent, web.erin, { agent_id: a.agent.id })
    expect(await parties(c, web.erin)).not.toContain(second.agent.id)
    const third = await register("e3")
    expect(third.agent.primary).toBe(true)
    expect(await parties(c, web.erin)).toContain(third.agent.id)
  }
)
