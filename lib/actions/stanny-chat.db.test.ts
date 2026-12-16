import { afterAll, beforeAll, expect, mock, test } from "bun:test"
import { randomBytes } from "node:crypto"

// The text Stanny's dm (issue 596) against a real, migrated Postgres named
// by INBOX_TEST_DATABASE_URL; skipped without one. Keycloak is stubbed.
const url = process.env.INBOX_TEST_DATABASE_URL
if (url) process.env.DATABASE_URL = url

const TAG = `sctest${randomBytes(3).toString("hex")}`
process.env.STANNY_WORKER_TOKEN = "w".repeat(40)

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
const { and, eq, inArray, isNull, sql } = await import("drizzle-orm")
const schema = await import("@/lib/db/schema")
const { Refusal, runAction } = await import("@/lib/actions/define")
const ch = await import("@/lib/actions/chat")
const ag = await import("@/lib/actions/agents")
const sc = await import("@/lib/actions/stanny-chat")
const { stannyAgentId } = await import("@/lib/actions/stanny-open")

type Actor = {
  userId: string
  via: "web" | "mcp" | "api"
  tokenId?: string
  agent?: "account" | "stanny"
  agentId?: string
}
const web: Record<string, Actor> = {}
const run = <O>(action: unknown, actor: Actor, input: unknown = {}) =>
  runAction(action as never, actor, input) as Promise<O>
async function refused(promise: Promise<unknown>, text: string) {
  const error = await promise.then(
    () => null,
    (e: unknown) => e
  )
  expect(error).toBeInstanceOf(Refusal)
  expect(String(error)).toContain(text)
}
const open = (who: string) =>
  (process.env.STANNY_CHAT_MEMBERS = who
    .split(",")
    .map((k) => `${TAG}-${k}`)
    .join(","))
const dmWithStanny = (who: string) =>
  run<{ channel_id: string }>(ch.openDm, web[who], { with: "@stanny" })
const agentsIn = async (channelId: string) =>
  (
    await db
      .select({ agentId: schema.chatMembers.agentId })
      .from(schema.chatMembers)
      .where(eq(schema.chatMembers.channelId, channelId))
  ).flatMap((r) => (r.agentId ? [r.agentId] : []))

/** The worker's session for this dm, as an actor. */
async function session(channelId: string): Promise<Actor> {
  const made = await sc.startStannyDmSession(channelId)
  const [row] = await db
    .select({
      id: schema.stannySessions.id,
      userId: schema.stannySessions.userId,
    })
    .from(schema.stannySessions)
    .where(
      and(
        eq(schema.stannySessions.channelId, channelId),
        isNull(schema.stannySessions.revokedAt)
      )
    )
  expect(made.token).toStartWith("wst_")
  return { userId: row.userId, via: "api", agent: "stanny", tokenId: row.id }
}

beforeAll(async () => {
  if (!url) return
  for (const key of ["alice", "bob"]) {
    const [row] = await db
      .insert(schema.user)
      .values({
        name: `${TAG}${key}`,
        username: `${TAG}-${key}`,
        email: `${key}@${TAG}.test`,
        emailVerified: true,
      })
      .returning({ id: schema.user.id })
    web[key] = { userId: row.id, via: "web" }
  }
  // Alice has a primary agent: it sits in her dms, but never in Stanny's.
  await run(ag.createAgent, web.alice, { handle: `${TAG}bot`, name: "Bot" })
})

afterAll(async () => {
  if (!url) return
  const ids = Object.values(web).map((p) => p.userId)
  const dms = await db
    .select({ id: schema.chatMembers.channelId })
    .from(schema.chatMembers)
    .where(inArray(schema.chatMembers.userId, ids))
  if (dms.length)
    await db.delete(schema.chatChannels).where(
      inArray(
        schema.chatChannels.id,
        dms.map((d) => d.id)
      )
    )
  await db.delete(schema.user).where(inArray(schema.user.id, ids))
})

test.skipIf(!url)("the migration made the ownerless Stanny row", async () => {
  const [row] = await db
    .select()
    .from(schema.agents)
    .where(eq(schema.agents.handle, "stanny"))
  expect(row.ownerId).toBeNull()
  expect(row.name).toBe("小昱宏")
  expect(await stannyAgentId()).toBe(row.id)
})

test.skipIf(!url)("closed: members neither see nor reach Stanny", async () => {
  process.env.STANNY_CHAT_MEMBERS = ""
  const listed = await run<{ agents: { handle: string }[] }>(
    ag.listAgents,
    web.alice
  )
  expect(listed.agents.some((a) => a.handle === "stanny")).toBe(false)
  await refused(dmWithStanny("alice"), "找不到")
})

test.skipIf(!url)(
  "the chat list offers Stanny to those it is open to, before the first visit",
  async () => {
    type Listed = {
      stanny_dm: null | {
        id: string | null
        peer: { kind: string; id: string; handle: string | null }
      }
    }
    const listed = async (who: string) =>
      (await run<Listed>(ch.listChannels, web[who], {})).stanny_dm
    process.env.STANNY_CHAT_MEMBERS = ""
    expect(await listed("alice")).toBeNull()
    open("alice")
    const before = (await listed("alice"))!
    expect(before.id).toBeNull()
    expect(before.peer).toMatchObject({
      kind: "agent",
      id: (await stannyAgentId())!,
      handle: "stanny",
    })
    expect(await listed("bob")).toBeNull()
    const { channel_id } = await dmWithStanny("alice")
    expect((await listed("alice"))!.id).toBe(channel_id)
  }
)

test.skipIf(!url)(
  "open: a dm with Stanny holds no member's agent",
  async () => {
    open("alice")
    const listed = await run<{ agents: { handle: string; note: string }[] }>(
      ag.listAgents,
      web.alice
    )
    expect(listed.agents.find((a) => a.handle === "stanny")?.note).toBe(
      "實驗室助理"
    )
    const { channel_id } = await dmWithStanny("alice")
    expect(await agentsIn(channel_id)).toEqual([(await stannyAgentId())!])
    // Bob is not on the list yet.
    await refused(dmWithStanny("bob"), "找不到")

    // A new primary agent joins alice's dms, but not this one.
    const other = await run<{ id: string }>(ag.createAgent, web.alice, {
      handle: `${TAG}two`,
      name: "Two",
    })
    await run(ag.setPrimaryAgent, web.alice, { agent_id: other.id })
    expect(await agentsIn(channel_id)).toEqual([(await stannyAgentId())!])
  }
)

test.skipIf(!url)("Stanny is kept out of channels for now", async () => {
  open("alice")
  await refused(
    run(ch.createChannel, web.alice, {
      kind: "private",
      name: `${TAG} room`,
      members: ["@stanny"],
    }),
    "只在私訊"
  )
})

test.skipIf(!url)(
  "a dm session reads and answers only its own dm",
  async () => {
    open("alice,bob")
    const a = (await dmWithStanny("alice")).channel_id
    const b = (await dmWithStanny("bob")).channel_id
    await run(ch.sendChatMessage, web.alice, {
      channel_id: a,
      body: "嗨小昱宏",
    })
    await run(ch.sendChatMessage, web.bob, {
      channel_id: b,
      body: "bob 的秘密",
    })

    const s = await session(a)
    expect(s.userId).toBe(web.alice.userId)
    const read = await run<{ messages: { from: string; body: string }[] }>(
      sc.listStannyDm,
      s
    )
    expect(read.messages.map((m) => [m.from, m.body])).toEqual([
      ["member", "嗨小昱宏"],
    ])
    expect(JSON.stringify(read)).not.toContain("bob 的秘密")

    const { count, gt } = await import("drizzle-orm")
    const mailBefore = new Date()
    const reply = await run<{ message_id: string }>(sc.postStannyReply, s, {
      body: "嗨！",
      client_ref: `${TAG}-1`,
    })
    const again = await run<{ message_id: string; duplicate: boolean }>(
      sc.postStannyReply,
      s,
      { body: "嗨！", client_ref: `${TAG}-1` }
    )
    expect(again).toMatchObject({
      message_id: reply.message_id,
      duplicate: true,
    })
    const [row] = await db
      .select()
      .from(schema.chatMessages)
      .where(eq(schema.chatMessages.id, reply.message_id))
    expect(row.authorAgentId).toBe((await stannyAgentId())!)
    expect(row.authorUserId).toBeNull()
    expect(row.channelId).toBe(a)

    // A reply reaches alice's devices as a dm does, and sends no mail.
    const [mail] = await db
      .select({ n: count() })
      .from(schema.mailOutbox)
      .where(
        and(
          gt(schema.mailOutbox.createdAt, mailBefore),
          sql`${`alice@${TAG}.test`} = any(${schema.mailOutbox.to})`
        )
      )
    expect(mail.n).toBe(0)

    // A session made for bob's dm cannot be pointed at alice's.
    const sb = await session(b)
    expect(
      (await run<{ channel_id: string }>(sc.listStannyDm, sb)).channel_id
    ).toBe(b)
    // Neither a member nor a voice session may use these.
    await refused(run(sc.listStannyDm, web.alice), "只有小昱宏")
  }
)

test.skipIf(!url)("a new session ends the dm's older one", async () => {
  open("alice")
  const { channel_id } = await dmWithStanny("alice")
  await run(ch.sendChatMessage, web.alice, { channel_id, body: "在嗎" })
  const first = await session(channel_id)
  await session(channel_id)
  const [old] = await db
    .select({ revokedAt: schema.stannySessions.revokedAt })
    .from(schema.stannySessions)
    .where(eq(schema.stannySessions.id, first.tokenId!))
  expect(old.revokedAt).not.toBeNull()
})

test.skipIf(!url)("no session for a member taken off the list", async () => {
  open("alice")
  const { channel_id } = await dmWithStanny("alice")
  process.env.STANNY_CHAT_MEMBERS = ""
  await refused(sc.startStannyDmSession(channel_id), "還沒開放")
})

test("the worker token: exact, and unset means no worker", () => {
  const req = (auth?: string) =>
    new Request("https://x.test", {
      headers: auth ? { authorization: auth } : {},
    })
  expect(sc.isStannyWorker(req(`Bearer ${"w".repeat(40)}`))).toBe(true)
  expect(sc.isStannyWorker(req(`Bearer ${"w".repeat(39)}x`))).toBe(false)
  expect(sc.isStannyWorker(req())).toBe(false)
  const keep = process.env.STANNY_WORKER_TOKEN
  process.env.STANNY_WORKER_TOKEN = ""
  expect(sc.isStannyWorker(req("Bearer "))).toBe(false)
  process.env.STANNY_WORKER_TOKEN = keep
})

test.skipIf(!url)("a session only right after the member wrote", async () => {
  open("bob")
  const { channel_id } = await dmWithStanny("bob")
  const s = await (async () => {
    await run(ch.sendChatMessage, web.bob, { channel_id, body: "問一下" })
    return session(channel_id)
  })()
  await run(sc.postStannyReply, s, { body: "好" })
  // Stanny spoke last: nothing to answer.
  await refused(sc.startStannyDmSession(channel_id), "沒有剛傳的訊息")
  // A message older than the window does not count either.
  await run(ch.sendChatMessage, web.bob, { channel_id, body: "很久以前" })
  await db.execute(
    sql`update chat_messages set created_at = now() - interval '11 minutes' where channel_id = ${channel_id}`
  )
  await refused(sc.startStannyDmSession(channel_id), "沒有剛傳的訊息")
})

test.skipIf(!url)(
  "Stanny hears the member; the member sees Stanny; no agent of hers does",
  async () => {
    open("alice")
    const stanny = (await stannyAgentId())!
    const { channel_id } = await dmWithStanny("alice")
    const [{ last }] = (
      await db.execute(
        sql`select coalesce(max(id), 0)::bigint as last from inbox_events`
      )
    ).rows as { last: string }[]
    const sent = await run<{ message_id: string }>(
      ch.sendChatMessage,
      web.alice,
      {
        channel_id,
        body: "幫我記一下明天考試",
      }
    )
    // The worker's stream: Stanny's own events, the dm notice among them.
    const { eventsAfter } = await import("@/lib/actions/inbox-events")
    const heard = await eventsAfter({ agentId: stanny }, Number(last), 100, {
      chat: true,
    })
    const notice = heard.find(
      (e) =>
        e.type === "agent.direct_message" &&
        e.chat?.message_id === sent.message_id
    )
    expect(notice).toBeDefined()
    // What the worker's token is sent carries no text.
    const shown = JSON.stringify(sc.eventForStannyWorker(notice!))
    expect(shown).not.toContain("明天考試")
    expect(shown).toContain(sent.message_id)

    const s = await session(channel_id)
    await run(sc.postStannyReply, s, { body: `@${TAG}-alice 記住了` })

    // Alice sees it in her dm, from 小昱宏, the lab's assistant.
    const list = await run<{
      messages: {
        body: string
        author: { display_name: string; note: string | null }
      }[]
    }>(ch.listMessages, web.alice, { channel_id })
    const reply = list.messages.find((m) => m.body.includes("記住了"))!
    expect(reply.author.display_name).toBe("小昱宏")
    expect(reply.author.note).toBe("實驗室助理")
    const channels = await run<{ channels: { id: string; kind: string }[] }>(
      ch.listChannels,
      web.alice,
      {}
    )
    expect(channels.channels.some((c) => c.id === channel_id)).toBe(true)

    // None of alice's own agents heard any of it, the @mention included.
    const mine = await db
      .select({ id: schema.agents.id })
      .from(schema.agents)
      .where(eq(schema.agents.ownerId, web.alice.userId))
    const ids = mine.map((a) => a.id)
    const events = await db
      .select({ id: schema.inboxEvents.id })
      .from(schema.inboxEvents)
      .where(
        and(
          inArray(schema.inboxEvents.agentId, ids),
          eq(schema.inboxEvents.channelId, channel_id)
        )
      )
    expect(events).toEqual([])
    const threads = await db
      .select({ id: schema.agentThreads.agentId })
      .from(schema.agentThreads)
      .where(
        and(
          inArray(schema.agentThreads.agentId, ids),
          eq(schema.agentThreads.channelId, channel_id)
        )
      )
    expect(threads).toEqual([])
  }
)

test.skipIf(!url)("one client_ref in two dms is two replies", async () => {
  open("alice,bob")
  const a = (await dmWithStanny("alice")).channel_id
  const b = (await dmWithStanny("bob")).channel_id
  await run(ch.sendChatMessage, web.alice, { channel_id: a, body: "1" })
  await run(ch.sendChatMessage, web.bob, { channel_id: b, body: "2" })
  const ra = await run<{ message_id: string; duplicate: boolean }>(
    sc.postStannyReply,
    await session(a),
    { body: "a", client_ref: "same" }
  )
  const rb = await run<{ message_id: string; duplicate: boolean }>(
    sc.postStannyReply,
    await session(b),
    { body: "b", client_ref: "same" }
  )
  expect(rb.duplicate).toBe(false)
  expect(rb.message_id).not.toBe(ra.message_id)
})

test.skipIf(!url)("a disabled Stanny stops answering", async () => {
  open("alice")
  const stanny = (await stannyAgentId())!
  const { channel_id } = await dmWithStanny("alice")
  await run(ch.sendChatMessage, web.alice, { channel_id, body: "還在嗎" })
  const s = await session(channel_id)
  await db
    .update(schema.agents)
    .set({ disabledAt: new Date() })
    .where(eq(schema.agents.id, stanny))
  try {
    await refused(run(sc.postStannyReply, s, { body: "在" }), "已停用")
  } finally {
    await db
      .update(schema.agents)
      .set({ disabledAt: null })
      .where(eq(schema.agents.id, stanny))
  }
})
