import { afterAll, beforeAll, expect, mock, test } from "bun:test"
import { randomBytes } from "node:crypto"

// Notices to a member's agents about what concerns the member (issue 515)
// against a real, migrated Postgres named by INBOX_TEST_DATABASE_URL;
// skipped without one. Keycloak is stubbed. Made-up members only.
const url = process.env.INBOX_TEST_DATABASE_URL
if (url) process.env.DATABASE_URL = url

const TAG = `nt${randomBytes(3).toString("hex")}`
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
  process.env.BETTER_AUTH_URL ??= "http://localhost:3000"
  mock.module("@/lib/auth/session", () => ({ getSession: async () => null }))
}

const { db } = await import("@/lib/db")
const { inArray } = await import("drizzle-orm")
const schema = await import("@/lib/db/schema")
const { Refusal, runAction } = await import("@/lib/actions/define")
const ch = await import("@/lib/actions/chat")
const ag = await import("@/lib/actions/agents")
const ib = await import("@/lib/actions/inbox")
const sf = await import("@/lib/actions/inbox-safety")
const ev = await import("@/lib/actions/inbox-events")
const nt = await import("@/lib/actions/agent-notices")
const { authenticate } = await import("@/lib/api-key-http")

type Actor = {
  userId: string
  via: "web" | "mcp" | "api"
  agent?: "account"
  agentId?: string
}
type Bot = { id: string; handle: string; token: string; actor: Actor }
const web: Record<string, Actor> = {}
const bot: Record<string, Bot> = {}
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
  const agent = await run<{ id: string; handle: string }>(
    ag.createAgent,
    web[owner],
    { handle: `${TAG}${name}`, name }
  )
  const key = await run<{ token: string }>(ag.createAgentKey, web[owner], {
    agent_id: agent.id,
    name: "test",
  })
  return {
    id: agent.id,
    handle: agent.handle,
    token: key.token,
    actor: {
      userId: web[owner].userId,
      via: "api",
      agent: "account",
      agentId: agent.id,
    },
  }
}

type Notice = Awaited<ReturnType<typeof ev.eventsAfter>>[number]
const notices = (b: Bot) =>
  ev.eventsAfter({ agentId: b.id }, 0, 100, { notices: true })
const noticesOf = async (b: Bot, messageId: string) =>
  (await notices(b)).filter((n: Notice) => n.chat?.message_id === messageId)

async function channel(
  owner: string,
  kind: "public" | "private",
  members: string[]
) {
  return run<{ id: string }>(ch.createChannel, web[owner], {
    kind,
    name: `${TAG} ${kind} ${randomBytes(2).toString("hex")}`,
    members,
  })
}
const say = (actor: Actor, channel_id: string, body: string, root?: string) =>
  run<{ message_id: string }>(ch.sendChatMessage, actor, {
    channel_id,
    body,
    ...(root && { thread_root_id: root }),
  })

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
  for (const key of KEYS) bot[key] = await makeBot(key, key.slice(0, 3))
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
  "an @mention of a member reaches their agent only, with the text",
  async () => {
    const c = await channel("alice", "private", [u("bob"), u("carol")])
    const text = `hi @${u("bob")} ${"x".repeat(300)}`
    const { message_id } = await say(web.alice, c.id, text)
    const [n] = await noticesOf(bot.bob, message_id)
    expect(n.type).toBe("owner.mentioned")
    expect(n.notice).toEqual({ about: "owner", kind: "mention", text })
    expect(n.from?.id).toBe(web.alice.userId)
    expect(await noticesOf(bot.carol, message_id)).toEqual([])
    expect(await noticesOf(bot.alice, message_id)).toEqual([])
    expect(await noticesOf(bot.dave, message_id)).toEqual([])
  }
)

const dmWith = async (from: string, to: string) =>
  (await run<{ channel_id: string }>(ch.openDm, web[from], { with: u(to) }))
    .channel_id
/** Everything the agent's stream carries for a message, types only. */
const heardOf = async (b: Bot, messageId: string) =>
  (await ev.eventsAfter({ agentId: b.id }, 0, 1000))
    .filter((e) => e.chat?.message_id === messageId)
    .map((e) => e.type)
    .sort()

test.skipIf(!url)("a direct message reaches the other's agent", async () => {
  const channel_id = await dmWith("alice", "bob")
  const { message_id } = await say(web.alice, channel_id, "dm text")
  expect((await noticesOf(bot.bob, message_id)).map((n) => n.type)).toEqual([
    "owner.direct_message",
  ])
  expect(await noticesOf(bot.alice, message_id)).toEqual([])
  const reply = await say(bot.bob.actor, channel_id, "got it", message_id)
  const after = await run<{
    messages: { body: string; author: { kind: string; id: string } }[]
  }>(ch.listMessages, web.alice, { channel_id, thread_root_id: message_id })
  expect(after.messages[1]).toMatchObject({
    body: "got it",
    author: { kind: "agent", id: bot.bob.id },
  })
  // Its own reply notifies neither itself nor its owner's agents.
  expect(await noticesOf(bot.bob, reply.message_id)).toEqual([])
  // A second agent of bob's is not in the dm and hears nothing of it.
  const extra = await makeBot("bob", "x")
  const next = await say(web.alice, channel_id, "only the primary")
  expect(await heardOf(extra, next.message_id)).toEqual([])
  // Taken out, the agent hears nothing more and reads no old thread.
  await run(ch.removeChannelMember, web.bob, {
    channel_id,
    member: `@${bot.bob.handle}`,
  })
  const gone = await say(web.alice, channel_id, `@${u("bob")} after`)
  expect(await heardOf(bot.bob, gone.message_id)).toEqual([])
  await refused(
    run(ch.listMessages, bot.bob.actor, {
      channel_id,
      thread_root_id: message_id,
    })
  )
  await run(ag.setPrimaryAgent, web.bob, { agent_id: bot.bob.id })
})

test.skipIf(!url)(
  "direct messages off: nothing of the owner's dms on the stream",
  async () => {
    const channel_id = await dmWith("alice", "bob")
    const queued = await say(web.alice, channel_id, "before")
    expect(await heardOf(bot.bob, queued.message_id)).toEqual([
      "chat.message.created",
      "owner.direct_message",
    ])
    await run(nt.setAgentNoticeSettings, web.bob, { direct_messages: false })
    const m = await say(web.alice, channel_id, "quiet")
    expect(await heardOf(bot.bob, queued.message_id)).toEqual([])
    expect(await heardOf(bot.bob, m.message_id)).toEqual([])
    // A channel bob's agent was added to still comes.
    const c = await channel("alice", "private", [
      u("bob"),
      `@${bot.bob.handle}`,
    ])
    const n = await say(web.alice, c.id, "in a channel")
    expect(await heardOf(bot.bob, n.message_id)).toEqual([
      "chat.message.created",
    ])
    await run(nt.setAgentNoticeSettings, web.bob, { direct_messages: true })
  }
)

test.skipIf(!url)(
  "two agents answering each other in a dm stop, threads or not",
  async () => {
    const channel_id = await dmWith("carol", "dave")
    await say(web.carol, channel_id, "start")
    const heard: number[] = []
    for (let i = 0; i < 4; i++) {
      const [from, to] = i % 2 ? [bot.dave, bot.carol] : [bot.carol, bot.dave]
      const m = await say(from.actor, channel_id, `top level ${i}`)
      heard.push((await noticesOf(to, m.message_id)).length)
    }
    expect(heard).toEqual([1, 1, 1, 0])
    await say(web.dave, channel_id, "a person")
    const m = await say(bot.carol.actor, channel_id, "again")
    expect((await noticesOf(bot.dave, m.message_id)).length).toBe(1)
  }
)

test.skipIf(!url)(
  "a blocked member's agent cannot write in the dm either",
  async () => {
    const channel_id = await dmWith("carol", "dave")
    await run(sf.blockInboxSender, web.carol, { member: u("dave") })
    await refused(say(bot.dave.actor, channel_id, "hello"))
    await run(sf.unblockInboxSender, web.carol, { member: u("dave") })
  }
)

test.skipIf(!url)("a task assigned reaches the assignee's agent", async () => {
  const room = await channel("alice", "private", [u("carol"), u("dave")])
  const { thread_id } = await run<{ thread_id: string }>(
    ib.createTask,
    web.alice,
    {
      to: [u("carol")],
      subject: "review",
      body: "please review",
      channel_id: room.id,
    }
  )
  const [n] = await noticesOf(bot.carol, thread_id)
  expect(n.type).toBe("owner.task.assigned")
  expect(n.notice?.text).toBe("please review")
  expect(await noticesOf(bot.bob, thread_id)).toEqual([])
  // A new assignee later hears of it too.
  await run(ib.updateTask, web.alice, {
    thread_id,
    assignees: [u("carol"), u("dave")],
  })
  const dave = (await notices(bot.dave)).filter(
    (x) => x.thread_id === thread_id
  )
  expect(dave.map((x) => x.type)).toEqual(["owner.task.assigned"])
})

test.skipIf(!url)(
  "an agent @mentioned outside its channel hears of it where its owner may read",
  async () => {
    const pub = await channel("alice", "public", [])
    const m = await say(web.alice, pub.id, `@${bot.dave.handle} look`)
    expect(
      (await noticesOf(bot.dave, m.message_id)).map((n) => n.type)
    ).toEqual(["agent.mentioned"])
    await say(bot.dave.actor, pub.id, "on it", m.message_id)
    // A private channel without its owner cannot push its text out.
    const priv = await channel("alice", "private", [u("bob")])
    const p = await say(web.alice, priv.id, `@${bot.dave.handle} secret`)
    expect(await noticesOf(bot.dave, p.message_id)).toEqual([])
    await refused(
      run(ch.listMessages, bot.dave.actor, {
        channel_id: priv.id,
        thread_root_id: p.message_id,
      })
    )
    // With its owner in it, it may.
    const withOwner = await channel("alice", "private", [u("dave")])
    const q = await say(web.alice, withOwner.id, `@${bot.dave.handle} hi`)
    expect((await noticesOf(bot.dave, q.message_id)).length).toBe(1)
  }
)

test.skipIf(!url)(
  "the owner's switch stops notices, queued ones included",
  async () => {
    const c = await channel("alice", "private", [u("bob")])
    const first = await say(web.alice, c.id, `@${u("bob")} one`)
    expect((await noticesOf(bot.bob, first.message_id)).length).toBe(1)
    await run(nt.setAgentNoticeSettings, web.bob, { mentions: false })
    expect(await noticesOf(bot.bob, first.message_id)).toEqual([])
    const second = await say(web.alice, c.id, `@${u("bob")} two`)
    expect(await noticesOf(bot.bob, second.message_id)).toEqual([])
    expect(await run<unknown>(nt.getAgentNoticeSettings, web.bob, {})).toEqual({
      tasks: true,
      mentions: false,
      direct_messages: true,
    })
    // Other kinds still come.
    const { channel_id } = await run<{ channel_id: string }>(
      ch.openDm,
      web.alice,
      { with: u("bob") }
    )
    const dm = await say(web.alice, channel_id, "still here")
    expect((await noticesOf(bot.bob, dm.message_id)).length).toBe(1)
    await run(nt.setAgentNoticeSettings, web.bob, { mentions: true })
    // An agent cannot change its owner's switch.
    await refused(
      run(nt.setAgentNoticeSettings, bot.bob.actor, { mentions: false })
    )
  }
)

test.skipIf(!url)("a member the owner blocked raises no notice", async () => {
  await run(sf.blockInboxSender, web.carol, { member: u("dave") })
  const c = await channel("dave", "private", [u("carol")])
  const m = await say(web.dave, c.id, `@${u("carol")} @${bot.carol.handle}`)
  expect(await noticesOf(bot.carol, m.message_id)).toEqual([])
  await run(sf.unblockInboxSender, web.carol, { member: u("dave") })
})

test.skipIf(!url)("agent-to-agent mention chains stop", async () => {
  const c = await channel("alice", "private", [
    u("bob"),
    `@${bot.alice.handle}`,
    `@${bot.bob.handle}`,
  ])
  const root = await say(web.alice, c.id, "start")
  const sent: string[] = []
  for (let i = 0; i < 4; i++) {
    const [from, to] = i % 2 ? [bot.bob, bot.alice] : [bot.alice, bot.bob]
    const m = await say(from.actor, c.id, `@${to.handle} ${i}`, root.message_id)
    sent.push(m.message_id)
  }
  const heard = async (b: Bot, id: string) => (await noticesOf(b, id)).length
  // 3 agent messages in a row: the 4th notifies nobody.
  expect(await heard(bot.bob, sent[0])).toBe(1)
  expect(await heard(bot.alice, sent[1])).toBe(1)
  expect(await heard(bot.bob, sent[2])).toBe(1)
  expect(await heard(bot.alice, sent[3])).toBe(0)
  // A person speaking resets it.
  await say(web.alice, c.id, "go on", root.message_id)
  const m = await say(
    bot.bob.actor,
    c.id,
    `@${bot.alice.handle} 5`,
    root.message_id
  )
  expect(await heard(bot.alice, m.message_id)).toBe(1)
})

test.skipIf(!url)(
  "an agent never reads its owner's events, nor another agent's notices",
  async () => {
    const c = await channel("carol", "private", [u("bob")])
    await say(web.carol, c.id, "no mention")
    const all = await ev.eventsAfter({ agentId: bot.bob.id }, 0, 1000)
    // Every row it reads is its own: chat events of its channels, notices.
    const own = await db
      .select({ id: schema.inboxEvents.id })
      .from(schema.inboxEvents)
      .where(inArray(schema.inboxEvents.agentId, [bot.bob.id]))
    expect(all.map((e) => e.id).sort()).toEqual(own.map((r) => r.id).sort())
    expect(all.some((e) => e.chat?.channel_id === c.id)).toBe(false)
    // list_agent_notices is for an agent key, and reads only its own.
    await refused(run(nt.listAgentNotices, web.bob, {}))
    const mine = await run<{ notices: Notice[] }>(
      nt.listAgentNotices,
      bot.bob.actor,
      {}
    )
    const carols = await notices(bot.carol)
    const ids = new Set(mine.notices.map((n) => n.id))
    expect(carols.some((n) => ids.has(n.id))).toBe(false)
    expect(mine.notices.length).toBeGreaterThan(0)
  }
)

test.skipIf(!url)(
  "a disabled agent and a revoked key get nothing",
  async () => {
    const extra = await makeBot("carol", "two")
    const req = (token: string) =>
      new Request("https://portal.test/api/inbox/stream", {
        headers: { authorization: `Bearer ${token}` },
      })
    await run(ag.disableAgent, web.carol, { agent_id: extra.id })
    expect(
      await authenticate(req(extra.token), { agents: true })
    ).toBeInstanceOf(Response)
    const c = await channel("alice", "private", [u("carol")])
    const m = await say(web.alice, c.id, `@${u("carol")}`)
    expect(await noticesOf(extra, m.message_id)).toEqual([])
    expect((await noticesOf(bot.carol, m.message_id)).length).toBe(1)
    const keys = await run<{
      agents: { id: string; keys: { id: string }[] }[]
    }>(ag.listMyAgents, web.carol, {})
    const key = keys.agents.find((a) => a.id === bot.carol.id)!.keys[0]
    await run(ag.revokeAgentKey, web.carol, { id: key.id })
    const res = await authenticate(req(bot.carol.token), { agents: true })
    expect(res).toBeInstanceOf(Response)
    expect((res as Response).status).toBe(401)
  }
)

test.skipIf(!url)("the stream carries a notice to the agent key", async () => {
  const { GET } = await import("@/app/api/inbox/stream/route")
  const abort = new AbortController()
  const res = await GET(
    new Request("https://portal.test/api/inbox/stream", {
      headers: { authorization: `Bearer ${bot.alice.token}` },
      signal: abort.signal,
    })
  )
  const reader = res.body!.getReader()
  const c = await channel("bob", "private", [u("alice")])
  // The stream starts at now: send after it is listening.
  await new Promise((r) => setTimeout(r, 300))
  const m = await say(web.bob, c.id, `@${u("alice")} stream`)
  let text = ""
  const deadline = Date.now() + 5000
  while (!text.includes(m.message_id) && Date.now() < deadline) {
    const { value } = await Promise.race([
      reader.read(),
      new Promise<{ value: undefined }>((r) =>
        setTimeout(() => r({ value: undefined }), 500)
      ),
    ])
    if (value) text += new TextDecoder().decode(value)
  }
  abort.abort()
  expect(text).toContain("event: owner.mentioned")
  expect(text).toContain(m.message_id)
})

test.skipIf(!url)(
  "a grant ends when the owner can no longer read the channel",
  async () => {
    const c = await channel("alice", "private", [u("bob")])
    const m = await say(web.alice, c.id, `@${u("bob")} before`)
    const read = () =>
      run(ch.listMessages, bot.bob.actor, {
        channel_id: c.id,
        thread_root_id: m.message_id,
      })
    await read()
    await run(ch.removeChannelMember, web.alice, {
      channel_id: c.id,
      member: u("bob"),
    })
    await refused(read())
    await refused(say(bot.bob.actor, c.id, "still here?", m.message_id))
    // Switching notices off does not end a grant: only access does.
    const d = await channel("alice", "private", [u("bob")])
    const n = await say(web.alice, d.id, `@${u("bob")} hi`)
    await run(nt.setAgentNoticeSettings, web.bob, { mentions: false })
    await run(ch.listMessages, bot.bob.actor, {
      channel_id: d.id,
      thread_root_id: n.message_id,
    })
    await run(nt.setAgentNoticeSettings, web.bob, { mentions: true })
    // Leaving ends it too.
    await run(ch.leaveChannel, web.bob, { channel_id: d.id })
    await refused(
      run(ch.listMessages, bot.bob.actor, {
        channel_id: d.id,
        thread_root_id: n.message_id,
      })
    )
  }
)

test.skipIf(!url)(
  "a reply in an inbox thread in a dm is a direct message",
  async () => {
    const { thread_id } = await run<{ thread_id: string }>(
      ib.sendMessage,
      web.carol,
      { to: [u("dave")], subject: "hello", body: "first" }
    )
    const reply = await run<{ post_id: string }>(ib.replyInbox, web.dave, {
      thread_id,
      body: "a reply",
    })
    const heard = (await notices(bot.carol)).filter(
      (n) => n.chat?.message_id === reply.post_id
    )
    expect(heard.map((n) => n.type)).toEqual(["owner.direct_message"])
    expect(heard[0].notice?.text).toBe("a reply")
  }
)
