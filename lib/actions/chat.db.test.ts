import { afterAll, beforeAll, expect, mock, test } from "bun:test"
import { randomBytes } from "node:crypto"

// Lab chat (issue 497) against a real, migrated Postgres named by
// INBOX_TEST_DATABASE_URL; skipped without one. Keycloak is stubbed.
const url = process.env.INBOX_TEST_DATABASE_URL
if (url) process.env.DATABASE_URL = url

const TAG = `chtest${randomBytes(3).toString("hex")}`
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
const { inArray } = await import("drizzle-orm")
const schema = await import("@/lib/db/schema")
const { Refusal, runAction } = await import("@/lib/actions/define")
const ch = await import("@/lib/actions/chat")
const ag = await import("@/lib/actions/agents")
const ib = await import("@/lib/actions/inbox")
const sf = await import("@/lib/actions/inbox-safety")
const ev = await import("@/lib/actions/inbox-events")

type Actor = {
  userId: string
  via: "web" | "mcp" | "api"
  client?: string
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

type Sent = {
  message_id: string | null
  seq: number | null
  held: boolean
  pending_id: string | null
  duplicate: boolean
}
type Listed = {
  channels: {
    id: string
    kind: string
    name: string
    unread: number
    mentions: number
  }[]
  browse: { id: string }[]
  me: { kind: string; handle: string | null }
}
type Messages = {
  messages: {
    id: string
    seq: number
    thread_title?: string | null
    body: string
    author: { kind: string; label: string } | null
    replies: { count: number } | null
    reply_to: { id: string; text: string; deleted: boolean } | null
    deleted: boolean
  }[]
}

let agentActor: Actor
let agentHandle: string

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
const send = (actor: Actor, channel_id: string, body: string, extra = {}) =>
  run<Sent>(ch.sendChatMessage, actor, { channel_id, body, ...extra })
const listed = (actor: Actor) => run<Listed>(ch.listChannels, actor, {})
const unreadOf = async (actor: Actor, id: string) =>
  (await listed(actor)).channels.find((c) => c.id === id)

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
  agentHandle = `${TAG}bot`
  const agent = await run<{ id: string }>(ag.createAgent, web.alice, {
    handle: agentHandle,
    name: "Bot",
  })
  agentActor = {
    userId: web.alice.userId,
    via: "api",
    agent: "account",
    agentId: agent.id,
    client: "test-agent",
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

test.skipIf(!url)(
  "concurrent sends get seq 1..n with no gap or repeat",
  async () => {
    const c = await channel("alice", "private", [u("bob")])
    const sent = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        send(i % 2 ? web.alice : web.bob, c.id, `m${i}`)
      )
    )
    expect(sent.map((s) => s.seq!).sort((a, b) => a - b)).toEqual(
      Array.from({ length: 20 }, (_, i) => i + 1)
    )
    const { messages } = await run<Messages>(ch.listMessages, web.alice, {
      channel_id: c.id,
      limit: 200,
    })
    expect(messages.map((m) => m.seq)).toEqual(
      Array.from({ length: 20 }, (_, i) => i + 1)
    )
  }
)

test.skipIf(!url)(
  "a repeated client_ref returns the first message",
  async () => {
    const c = await channel("alice", "private", [u("bob")])
    const first = await send(web.alice, c.id, "once", { client_ref: "r-1" })
    const again = await send(web.alice, c.id, "once", { client_ref: "r-1" })
    expect(again).toMatchObject({
      message_id: first.message_id,
      seq: first.seq,
      duplicate: true,
    })
    const { messages } = await run<Messages>(ch.listMessages, web.bob, {
      channel_id: c.id,
    })
    expect(messages).toHaveLength(1)
  }
)

test.skipIf(!url)(
  "unread and mentions count others' messages after the read mark",
  async () => {
    const c = await channel("alice", "private", [u("bob")])
    await send(web.alice, c.id, "one")
    await send(web.alice, c.id, `two @${u("bob")}`)
    expect(await unreadOf(web.bob, c.id)).toMatchObject({
      unread: 2,
      mentions: 1,
    })
    // The sender's own messages are read.
    expect(await unreadOf(web.alice, c.id)).toMatchObject({ unread: 0 })
    // Posting reads the channel up to one's own message.
    await send(web.bob, c.id, "mine")
    expect(await unreadOf(web.bob, c.id)).toMatchObject({
      unread: 0,
      mentions: 0,
    })
    expect(await unreadOf(web.alice, c.id)).toMatchObject({ unread: 1 })
    // Unread from seq 2 again: alice's second message counts, bob's own not.
    await run(ch.markChannelRead, web.bob, {
      channel_id: c.id,
      seq: 2,
      unread: true,
    })
    expect(await unreadOf(web.bob, c.id)).toMatchObject({
      unread: 1,
      mentions: 1,
    })
    await run(ch.markChannelRead, web.bob, { channel_id: c.id })
    expect(await unreadOf(web.bob, c.id)).toMatchObject({
      unread: 0,
      mentions: 0,
    })
    // Someone outside a private channel cannot post in it.
    await refused(send(web.carol, c.id, "x"), "找不到")
  }
)

test.skipIf(!url)(
  "replies: on the one timeline with what they answer, titles only on a message",
  async () => {
    const c = await channel("alice", "public", [u("bob")])
    const root = await send(web.alice, c.id, "topic", {
      thread_title: "A task",
    })
    await send(web.bob, c.id, "reply", { thread_root_id: root.message_id })
    await refused(
      send(web.bob, c.id, "x", {
        thread_root_id: root.message_id,
        thread_title: "t",
      }),
      "不能有標題"
    )
    const main = await run<Messages>(ch.listMessages, web.alice, {
      channel_id: c.id,
    })
    expect(main.messages.map((m) => m.body)).toEqual(["topic", "reply"])
    expect(main.messages[0].replies).toMatchObject({ count: 1 })
    expect(main.messages[0].reply_to).toBeNull()
    expect(main.messages[1].reply_to).toMatchObject({
      id: root.message_id,
      text: "A task",
      deleted: false,
    })
    const thread = await run<Messages>(ch.listMessages, web.alice, {
      channel_id: c.id,
      thread_root_id: root.message_id,
    })
    expect(thread.messages.map((m) => m.body)).toEqual(["topic", "reply"])
    // A reply to a reply joins the message that one answers.
    await send(web.alice, c.id, `@${u("bob")} look`, {
      thread_root_id: main.messages[1].id,
    })
    const after = await run<Messages>(ch.listMessages, web.bob, {
      channel_id: c.id,
    })
    expect(after.messages.at(-1)?.reply_to?.id).toBe(root.message_id!)
    // A mention in a reply counts, and reading the channel reads it.
    expect(await unreadOf(web.bob, c.id)).toMatchObject({
      unread: 1,
      mentions: 1,
    })
    await run(ch.markChannelRead, web.bob, { channel_id: c.id })
    expect(await unreadOf(web.bob, c.id)).toMatchObject({
      unread: 0,
      mentions: 0,
    })
  }
)

test.skipIf(!url)(
  "private channels are invisible outside; public ones readable and joinable",
  async () => {
    const priv = await channel("alice", "private", [])
    await send(web.alice, priv.id, "secret")
    await refused(
      run(ch.listMessages, web.dave, { channel_id: priv.id }),
      "找不到"
    )
    await refused(send(web.dave, priv.id, "hi"), "找不到")
    await refused(run(ch.joinChannel, web.dave, { channel_id: priv.id }))
    const pub = await channel("alice", "public", [])
    await send(web.alice, pub.id, "hello")
    expect((await listed(web.dave)).browse.map((b) => b.id)).toContain(pub.id)
    const read = await run<Messages>(ch.listMessages, web.dave, {
      channel_id: pub.id,
    })
    expect(read.messages[0].body).toBe("hello")
    // Posting in a public channel joins it.
    await send(web.dave, pub.id, "me too")
    expect((await listed(web.dave)).channels.map((c) => c.id)).toContain(pub.id)
  }
)

test.skipIf(!url)("a dm is one per pair, and a block stops it", async () => {
  const a = await run<{ channel_id: string }>(ch.openDm, web.carol, {
    with: u("dave"),
  })
  const b = await run<{ channel_id: string }>(ch.openDm, web.dave, {
    with: u("carol"),
  })
  expect(b.channel_id).toBe(a.channel_id)
  await send(web.carol, a.channel_id, "hi dave")
  await run(sf.blockInboxSender, web.dave, { member: u("carol") })
  await refused(send(web.carol, a.channel_id, "again"), "不收你的訊息")
  await refused(run(ch.openDm, web.carol, { with: u("dave") }), "不收你的訊息")
  // The blocked one may still be written to by the blocker.
  await send(web.dave, a.channel_id, "bye")
  await run(sf.unblockInboxSender, web.dave, { member: u("carol") })
})

test.skipIf(!url)(
  "an agent posts as itself in a channel it was added to",
  async () => {
    const c = await channel("bob", "private", [`@${agentHandle}`])
    const root = await send(web.bob, c.id, `@${agentHandle} please`)
    expect(await unreadOf(agentActor, c.id)).toMatchObject({ mentions: 1 })
    const reply = await send(agentActor, c.id, "on it", {
      thread_root_id: root.message_id,
    })
    expect(reply.held).toBe(false)
    const thread = await run<Messages>(ch.listMessages, web.bob, {
      channel_id: c.id,
      thread_root_id: root.message_id,
    })
    expect(thread.messages[1].author).toMatchObject({
      kind: "agent",
      label: "Bot",
      note: `${TAG}alice 的 agent`,
    })
    expect((await listed(agentActor)).me).toMatchObject({
      kind: "agent",
      handle: agentHandle,
    })
  }
)

test.skipIf(!url)(
  "an agent cannot reach a channel it is not in, nor a dm it was taken out of",
  async () => {
    const pub = await channel("bob", "public", [])
    await refused(
      run(ch.listMessages, agentActor, { channel_id: pub.id }),
      "找不到"
    )
    await refused(send(agentActor, pub.id, "hi"), "找不到")
    // Its owner's dm with bob.
    const dm = await run<{ channel_id: string }>(ch.openDm, web.alice, {
      with: u("bob"),
    })
    await send(web.bob, dm.channel_id, "private to alice")
    // As alice's primary agent it is in her dms (issue 515), until she
    // takes it out.
    await run(ch.listMessages, agentActor, { channel_id: dm.channel_id })
    await run(ch.removeChannelMember, web.alice, {
      channel_id: dm.channel_id,
      member: `@${agentHandle}`,
    })
    await refused(
      run(ch.listMessages, agentActor, { channel_id: dm.channel_id }),
      "找不到"
    )
    await refused(
      run(ch.getChannel, agentActor, { channel_id: dm.channel_id }),
      "找不到"
    )
    const mine = (await listed(agentActor)).channels.map((c) => c.id)
    expect(mine).not.toContain(dm.channel_id)
    // Nor the owner's inbox, nor opening channels or dms.
    await refused(run(ib.listMyInbox, agentActor, {}), "agent 帳號不能用")
    await refused(
      run(ch.openDm, agentActor, { with: u("bob") }),
      "agent 帳號不能用"
    )
    await refused(
      run(ch.createChannel, agentActor, { kind: "public", name: "x" }),
      "agent 帳號不能用"
    )
    // Anyone may open a dm with the agent; the owner is not in it.
    const withBot = await run<{ channel_id: string }>(ch.openDm, web.bob, {
      with: `@${agentHandle}`,
    })
    await send(agentActor, withBot.channel_id, "hello bob")
    await refused(
      run(ch.listMessages, web.alice, { channel_id: withBot.channel_id }),
      "找不到"
    )
  }
)

test.skipIf(!url)(
  "events: others hear a message, the author does not, old listeners see none",
  async () => {
    const c = await channel("carol", "private", [u("dave"), `@${agentHandle}`])
    const before = {
      dave: await ev.latestEventId(web.dave.userId),
      carol: await ev.latestEventId(web.carol.userId),
      bot: await ev.latestEventId({ agentId: agentActor.agentId! }),
    }
    const sent = await send(web.carol, c.id, "news")
    const dave = await ev.eventsAfter(web.dave.userId, before.dave, 100, {
      chat: true,
    })
    expect(dave.map((e) => [e.type, e.chat?.message_id])).toEqual([
      ["chat.message.created", sent.message_id],
    ])
    expect(await ev.eventsAfter(web.dave.userId, before.dave)).toEqual([])
    expect(
      await ev.eventsAfter(web.carol.userId, before.carol, 100, { chat: true })
    ).toEqual([])
    const bot = await ev.eventsAfter(
      { agentId: agentActor.agentId! },
      before.bot
    )
    expect(bot.map((e) => e.chat?.seq)).toEqual([sent.seq])
  }
)

test.skipIf(!url)(
  "an agent's send goes out at once, and is limited per hour",
  async () => {
    const c = await channel("dave", "private", [`@${agentHandle}`])
    const sent = await send(agentActor, c.id, "no hold any more")
    expect(sent).toMatchObject({ held: false, pending_id: null })

    // The hourly limit counts this agent's own messages.
    const { count, and, eq, gt, sql } = await import("drizzle-orm")
    const [{ n }] = await db
      .select({ n: count() })
      .from(schema.chatMessages)
      .where(
        and(
          eq(schema.chatMessages.authorAgentId, agentActor.agentId!),
          gt(schema.chatMessages.createdAt, sql`now() - interval '1 hour'`)
        )
      )
    for (let i = n; i < sf.HOURLY_POSTS; i++)
      await send(agentActor, c.id, `n${i}`)
    await refused(send(agentActor, c.id, "one too many"), "1 小時最多")
  }
)

test.skipIf(!url)(
  "edit and delete only one's own; a deleted message keeps no text",
  async () => {
    const c = await channel("bob", "private", [u("carol")])
    const m = await send(web.bob, c.id, "typo")
    await refused(
      run(ch.editChatMessage, web.carol, {
        message_id: m.message_id,
        body: "x",
      })
    )
    await run(ch.editChatMessage, web.bob, {
      message_id: m.message_id,
      body: "fixed",
    })
    await refused(
      run(ch.deleteChatMessage, web.carol, { message_id: m.message_id })
    )
    await run(ch.deleteChatMessage, web.bob, { message_id: m.message_id })
    const { messages } = await run<Messages>(ch.listMessages, web.carol, {
      channel_id: c.id,
    })
    expect(messages[0]).toMatchObject({ body: "", deleted: true })
  }
)

test.skipIf(!url)(
  "the inbox lives in chat: a thread in the dm, replies from chat reach it, an agent taken out of the dm hears none of it",
  async () => {
    const sent = await run<{ thread_id: string }>(ib.sendMessage, web.alice, {
      to: [u("bob")],
      subject: "Inbox in chat",
      body: "hello bob",
    })
    // The thread is a titled message in the dm of the two.
    const dm = (await listed(web.bob)).channels.find(
      (c) => c.kind === "dm" && c.name === `${TAG}alice`
    )
    expect(dm).toBeDefined()
    const thread = await run<Messages>(ch.listMessages, web.bob, {
      channel_id: dm!.id,
      thread_root_id: sent.thread_id,
    })
    expect(thread.messages[0]).toMatchObject({
      id: sent.thread_id,
      thread_title: "Inbox in chat",
    })
    // Bob answers in chat; Alice's inbox shows it unread and her stream
    // hears it as an inbox post.
    const before = await ev.latestEventId(web.alice.userId)
    const reply = await send(web.bob, dm!.id, "answered in chat", {
      thread_root_id: sent.thread_id,
    })
    const mine = await run<{ threads: { id: string; unread: boolean }[] }>(
      ib.listMyInbox,
      web.alice,
      {}
    )
    expect(mine.threads.find((t) => t.id === sent.thread_id)?.unread).toBe(true)
    const heard = await ev.eventsAfter(web.alice.userId, before)
    expect(heard.map((e) => [e.type, e.thread_id])).toContainEqual([
      "inbox.post.created",
      sent.thread_id,
    ])
    expect(reply.message_id).toBeTruthy()
    // Up to the message before the reply, the thread is still unread;
    // reading the channel to the reply reads the thread in the inbox too.
    const unreadInbox = async () =>
      (
        await run<{ threads: { id: string; unread: boolean }[] }>(
          ib.listMyInbox,
          web.alice,
          {}
        )
      ).threads.find((t) => t.id === sent.thread_id)?.unread
    await run(ch.markChannelRead, web.alice, {
      channel_id: dm!.id,
      seq: reply.seq! - 1,
    })
    expect(await unreadInbox()).toBe(true)
    await run(ch.markChannelRead, web.alice, { channel_id: dm!.id })
    expect(await unreadInbox()).toBe(false)
    // A chat thread is not an inbox thread.
    const c = await channel("alice", "public", [u("bob")])
    const root = await send(web.alice, c.id, "chat only", {
      thread_title: "Not inbox",
    })
    await send(web.bob, c.id, "re", { thread_root_id: root.message_id })
    const after = await run<{ threads: { id: string }[] }>(
      ib.listMyInbox,
      web.alice,
      {}
    )
    expect(after.threads.some((t) => t.id === root.message_id)).toBe(false)
    // Alice took her agent out of this dm above: it neither hears of Bob's
    // reply nor reads the thread or the dm (issue 515), and gets no inbox
    // event.
    expect(
      (await listed(agentActor)).channels.some((x) => x.id === dm!.id)
    ).toBe(false)
    await refused(
      run(ch.listMessages, agentActor, {
        channel_id: dm!.id,
        thread_root_id: sent.thread_id,
      })
    )
    await refused(run(ch.listMessages, agentActor, { channel_id: dm!.id }))
    const agentHeard = await ev.eventsAfter(
      { agentId: agentActor.agentId! },
      0,
      1000
    )
    expect(agentHeard.filter((e) => e.type.startsWith("inbox."))).toEqual([])
    expect(
      agentHeard
        .filter((e) => e.chat?.message_id === reply.message_id)
        .map((e) => e.type)
    ).toEqual([])
    await refused(run(ib.listMyInbox, agentActor, {}))
    await refused(
      run(ib.replyInbox, agentActor, {
        thread_id: sent.thread_id,
        body: "x",
      })
    )
  }
)

test.skipIf(!url)(
  "a member's dm with themselves: given before it exists, made on first open (issue 635)",
  async () => {
    type Peer = { kind: string; id: string; self: boolean; note: string | null }
    type Row = Listed["channels"][number] & { peer: Peer | null }
    type Listing = Omit<Listed, "channels"> & {
      channels: Row[]
      self_dm: { id: string | null; name: string; peer: Peer } | null
    }
    const listing = (actor: Actor, input = {}) =>
      run<Listing>(ch.listChannels, actor, input)
    const own = async (actor: Actor) =>
      (await listing(actor)).channels.filter((c) => c.peer?.self)
    // dave has never opened it: self_dm with no id, nothing in channels.
    const before = await listing(web.dave)
    expect(before.self_dm?.id).toBeNull()
    expect(before.self_dm?.peer.id).toBe(web.dave.userId)
    expect(before.self_dm?.peer.note).toBe("自己")
    expect(before.channels.some((c) => c.peer?.self)).toBe(false)
    // Given whatever kind is asked for.
    expect((await listing(web.dave, { kind: "public" })).self_dm?.id).toBeNull()

    // alice opens hers: only she and her primary agent are in it.
    const opened = await run<{ channel_id: string; created: boolean }>(
      ch.openDm,
      web.alice,
      { with: web.alice.userId }
    )
    expect(opened.created).toBe(true)
    const again = await run<{ channel_id: string; created: boolean }>(
      ch.openDm,
      web.alice,
      { with: u("alice") }
    )
    expect(again).toEqual({ channel_id: opened.channel_id, created: false })
    const parties = await ch.partiesOf(db, opened.channel_id)
    expect(parties.users).toEqual([web.alice.userId])
    expect(parties.agents).toEqual([agentActor.agentId!])
    // Not the same dm as the one with her own agent.
    const withBot = await run<{ channel_id: string }>(ch.openDm, web.alice, {
      with: `@${agentHandle}`,
    })
    expect(withBot.channel_id).not.toBe(opened.channel_id)

    // Listed once, by its id, named by her, for her and for her agent.
    const mine = await own(web.alice)
    expect(mine.map((c) => c.id)).toEqual([opened.channel_id])
    expect((await listing(web.alice)).self_dm?.id).toBe(opened.channel_id)
    expect((await listing(agentActor)).self_dm).toBeNull()
    const bots = await own(agentActor)
    expect(bots.map((c) => [c.id, c.peer?.id] as unknown[])).toEqual([
      [opened.channel_id, web.alice.userId],
    ])
    const got = await run<{ peer: Peer | null; name: string }>(
      ch.getChannel,
      web.alice,
      { channel_id: opened.channel_id }
    )
    expect(got.peer?.self).toBe(true)
    expect(got.name).toBe(`${TAG}alice`)

    // Her own notes are never unread, never pushed, never told to her agent.
    const bot = await ev.latestEventId({ agentId: agentActor.agentId! })
    const sent = await send(web.alice, opened.channel_id, "note to self")
    expect((await unreadOf(web.alice, opened.channel_id))?.unread).toBe(0)
    const pushed = await db
      .select()
      .from(schema.pushQueue)
      .where(inArray(schema.pushQueue.refId, [sent.message_id!]))
    expect(pushed).toEqual([])
    const heard = await ev.eventsAfter({ agentId: agentActor.agentId! }, bot)
    expect(heard.filter((e) => e.type.startsWith("agent."))).toEqual([])
    // Nobody else reads it.
    await refused(
      run(ch.listMessages, web.bob, { channel_id: opened.channel_id }),
      "找不到"
    )
  }
)

test.skipIf(!url)(
  "list_channels gives each channel's last message (issue 848)",
  async () => {
    type Last = { author: string | null; mine: boolean; text: string } | null
    const lastOf = async (actor: Actor, id: string) =>
      (
        await run<{ channels: { id: string; last: Last }[] }>(
          ch.listChannels,
          actor,
          {}
        )
      ).channels.find((c) => c.id === id)?.last
    const { id } = await run<{ id: string }>(ch.createChannel, web.alice, {
      kind: "public",
      name: `${TAG}last`,
    })
    await run(ch.joinChannel, web.bob, { channel_id: id })
    expect(await lastOf(web.alice, id)).toBeNull()
    await run(ch.sendChatMessage, web.alice, { channel_id: id, body: "first" })
    const second = await run<{ message_id: string }>(
      ch.sendChatMessage,
      web.bob,
      { channel_id: id, body: `two\nlines ${"x".repeat(200)}` }
    )
    const seen = await lastOf(web.alice, id)
    expect(seen?.author).toBe(`${TAG}bob`)
    expect(seen?.mine).toBe(false)
    expect(seen?.text.startsWith("two lines x")).toBe(true)
    expect(seen?.text.length).toBe(120)
    expect((await lastOf(web.bob, id))?.mine).toBe(true)
    // A deleted message is no last message.
    await run(ch.deleteChatMessage, web.bob, { message_id: second.message_id })
    expect((await lastOf(web.alice, id))?.text).toBe("first")
  }
)
