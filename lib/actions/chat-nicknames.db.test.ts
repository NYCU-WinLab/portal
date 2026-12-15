import { afterAll, beforeAll, expect, mock, test } from "bun:test"
import { randomBytes } from "node:crypto"

// Nicknames (issue 544) against a real, migrated Postgres named by
// INBOX_TEST_DATABASE_URL; skipped without one. Keycloak is stubbed.
const url = process.env.INBOX_TEST_DATABASE_URL
if (url) process.env.DATABASE_URL = url

const TAG = `nick${randomBytes(3).toString("hex")}`
const u = (key: string) => `${TAG}-${key}`
const real = (key: string) => `${TAG}${key}`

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
const { and, eq, inArray } = await import("drizzle-orm")
const schema = await import("@/lib/db/schema")
const { Refusal, runAction } = await import("@/lib/actions/define")
const ch = await import("@/lib/actions/chat")
const ag = await import("@/lib/actions/agents")
const nn = await import("@/lib/actions/chat-nicknames")
const cs = await import("@/lib/actions/chat-search")
const ev = await import("@/lib/actions/inbox-events")

type Actor = {
  userId: string
  via: "web" | "mcp" | "api"
  agent?: "account"
  agentId?: string
}
type Names = {
  id: string
  name: string
  display_name: string
  note: string | null
  nickname: string | null
  nickname_by?: { id: string } | null
}
type Line = {
  id: string
  body: string
  system: string | null
  author: Names | null
  reply_to: { author: string; author_note: string | null } | null
}
const web: Record<string, Actor> = {}
let bot: Actor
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

const room = async () =>
  (
    await run<{ id: string }>(ch.createChannel, web.alice, {
      kind: "private",
      name: `${TAG} ${randomBytes(2).toString("hex")}`,
      members: [u("bob"), u("carol"), `@${TAG}bot`],
    })
  ).id
const rename = (
  actor: Actor,
  channel_id: string,
  member: string,
  nickname: string | null
) =>
  run<Names & { changed: boolean }>(nn.setChannelNickname, actor, {
    channel_id,
    member,
    nickname,
  })
const send = (actor: Actor, channel_id: string, body: string, extra = {}) =>
  run<{ message_id: string }>(ch.sendChatMessage, actor, {
    channel_id,
    body,
    ...extra,
  })
const messages = async (actor: Actor, channel_id: string) =>
  (await run<{ messages: Line[] }>(ch.listMessages, actor, { channel_id }))
    .messages
const member = async (actor: Actor, channel_id: string, id: string) =>
  (
    await run<{ members: Names[] }>(ch.getChannel, actor, { channel_id })
  ).members.find((m) => m.id === id)!
const listed = async (actor: Actor, id: string) =>
  (
    await run<{
      channels: {
        id: string
        name: string
        unread: number
        mentions: number
        last_at: string | null
        peer: Names | null
      }[]
    }>(ch.listChannels, actor, {})
  ).channels.find((c) => c.id === id)!

beforeAll(async () => {
  if (!url) return
  for (const key of ["alice", "bob", "carol"]) {
    const [row] = await db
      .insert(schema.user)
      .values({
        name: real(key),
        username: u(key),
        email: `${key}@${TAG}.test`,
        emailVerified: true,
      })
      .returning({ id: schema.user.id })
    web[key] = { userId: row.id, via: "web" }
  }
  const agent = await run<{ id: string }>(ag.createAgent, web.alice, {
    handle: `${TAG}bot`,
    name: "Bot",
  })
  bot = {
    userId: web.alice.userId,
    via: "api",
    agent: "account",
    agentId: agent.id,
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
  "a nickname shows to everyone in that channel only, the real name in the note, until it is cleared",
  async () => {
    const [here, other] = [await room(), await room()]
    await send(web.bob, here, "hello")
    const set = await rename(web.alice, here, u("bob"), "  小‮碩 ")
    expect(set).toMatchObject({
      changed: true,
      name: real("bob"),
      display_name: "小碩",
      note: real("bob"),
    })
    for (const actor of [web.alice, web.bob, web.carol, bot]) {
      expect(await member(actor, here, web.bob.userId)).toMatchObject({
        name: real("bob"),
        display_name: "小碩",
        note: real("bob"),
        nickname_by: { id: web.alice.userId },
      })
      const [first, line] = await messages(actor, here)
      expect(first.author).toMatchObject({
        name: real("bob"),
        display_name: "小碩",
      })
      expect(line).toMatchObject({
        system: "nickname",
        body: `${real("alice")} 把 ${real("bob")} 的名字改成 小碩`,
      })
    }
    expect(await member(web.carol, other, web.bob.userId)).toMatchObject({
      display_name: real("bob"),
      note: null,
      nickname: null,
    })
    const [u1] = await db
      .select({ name: schema.user.name })
      .from(schema.user)
      .where(eq(schema.user.id, web.bob.userId))
    expect(u1.name).toBe(real("bob"))

    // The same name again changes nothing and says nothing.
    expect((await rename(web.carol, here, "小碩", "小碩")).changed).toBe(false)
    expect(await messages(web.alice, here)).toHaveLength(2)

    await rename(web.carol, here, "小碩", null)
    expect(await member(web.alice, here, web.bob.userId)).toMatchObject({
      display_name: real("bob"),
      note: null,
      nickname_by: null,
    })
    expect((await messages(web.alice, here)).at(-1)!.body).toBe(
      `${real("carol")} 把 小碩 的名字改回 ${real("bob")}`
    )
  }
)

test.skipIf(!url)(
  "an agent keeps its owner in the note, nicknamed or not, and renames nobody",
  async () => {
    const c = await room()
    const id = bot.agentId!
    expect(await member(web.bob, c, id)).toMatchObject({
      display_name: "Bot",
      note: `${real("alice")} 的 agent`,
    })
    await rename(web.bob, c, `@${TAG}bot`, "小幫手")
    expect(await member(web.bob, c, id)).toMatchObject({
      name: "Bot",
      display_name: "小幫手",
      note: `Bot，${real("alice")} 的 agent`,
    })
    await refused(rename(web.bob, c, id, real("alice")), "主人")
    await refused(rename(bot, c, u("bob"), "x"))
    await refused(rename(bot, c, id, "x"))
  }
)

test.skipIf(!url)(
  "a nickname is nobody else's name, at most 20 characters, and comes from inside the channel",
  async () => {
    const c = await room()
    await refused(rename(web.alice, c, u("bob"), real("carol")), "已經有人")
    await refused(
      rename(web.alice, c, u("bob"), ` ${real("carol").toUpperCase()}​`),
      "已經有人"
    )
    await refused(rename(web.alice, c, u("bob"), u("carol")), "已經有人")
    await refused(rename(web.alice, c, u("bob"), `${TAG}bot`), "已經有人")
    await rename(web.alice, c, u("bob"), "阿寶")
    await refused(rename(web.alice, c, u("carol"), "阿寶"), "已經有人")
    await refused(rename(web.alice, c, u("bob"), "​ "), "請填名字")
    await refused(rename(web.alice, c, u("bob"), "字".repeat(21)), "20")
    await rename(web.alice, c, u("bob"), "字".repeat(20))
    // The real name is the same as none.
    expect(
      (await rename(web.bob, c, u("bob"), real("bob"))).nickname
    ).toBeNull()

    const pub = await run<{ id: string }>(ch.createChannel, web.alice, {
      kind: "public",
      name: `${TAG} pub`,
    })
    await refused(rename(web.bob, pub.id, u("alice"), "x"), "不在這個頻道")
    await run(ch.updateChannel, web.alice, { channel_id: c, archived: true })
    await refused(rename(web.alice, c, u("bob"), "x"), "封存")
  }
)

test.skipIf(!url)(
  "the line is never unread, found, answered, edited, deleted, or newest activity",
  async () => {
    const c = await room()
    await send(web.alice, c, `${TAG}first`)
    await run(ch.markChannelRead, web.bob, { channel_id: c })
    await run(ch.markChannelRead, bot, { channel_id: c })
    const before = await listed(web.bob, c)
    const word = `zq${randomBytes(3).toString("hex")}`
    await rename(web.alice, c, u("carol"), word)
    const after = await listed(web.bob, c)
    expect(after).toMatchObject({ unread: 0, mentions: 0 })
    expect(after.last_at).toBe(before.last_at)
    expect((await listed(bot, c)).unread).toBe(0)
    const unread = await run<{ first: { channel_id: string } | null }>(
      ch.getUnread,
      web.bob,
      {}
    )
    expect(unread.first?.channel_id).not.toBe(c)
    const found = await run<{ messages: unknown[] }>(
      cs.searchMessages,
      web.alice,
      { query: word }
    )
    expect(found.messages).toEqual([])

    const line = (await messages(web.alice, c)).at(-1)!
    expect(line.system).toBe("nickname")
    await refused(
      run(ch.editChatMessage, web.alice, { message_id: line.id, body: "x" })
    )
    await refused(run(ch.deleteChatMessage, web.alice, { message_id: line.id }))
    await refused(send(web.bob, c, "x", { thread_root_id: line.id }))
    // Nobody is pushed or mentioned; agents hear only that the channel
    // changed.
    const types = (await ev.eventsAfter({ agentId: bot.agentId! }, 0, 500))
      .filter((e) => e.chat?.message_id === line.id)
      .map((e) => e.type)
    expect(types).toEqual(["chat.channel.updated"])
    const pushes = await db
      .select()
      .from(schema.pushQueue)
      .where(eq(schema.pushQueue.refId, line.id))
    expect(pushes).toEqual([])
  }
)

test.skipIf(!url)(
  "a direct message: both sides rename, the list, replies and search follow",
  async () => {
    const { channel_id: dm } = await run<{ channel_id: string }>(
      ch.openDm,
      web.alice,
      { with: u("bob") }
    )
    const word = `zw${randomBytes(3).toString("hex")}`
    const asked = await send(web.bob, dm, word)
    await send(web.alice, dm, "answer", { thread_root_id: asked.message_id })
    await rename(web.alice, dm, u("bob"), "寶哥")
    await rename(web.bob, dm, u("alice"), "艾姐")
    const mine = await listed(web.alice, dm)
    expect(mine.name).toBe("寶哥")
    expect(mine.peer).toMatchObject({ name: real("bob"), note: real("bob") })
    expect((await listed(web.bob, dm)).name).toBe("艾姐")
    const reply = (await messages(web.alice, dm)).find((m) => m.reply_to)!
    expect(reply.reply_to).toMatchObject({
      author: "寶哥",
      author_note: real("bob"),
    })
    const found = await run<{ messages: Record<string, string>[] }>(
      cs.searchMessages,
      web.alice,
      { query: word }
    )
    expect(found.messages[0]).toMatchObject({
      channel: "寶哥",
      channel_note: real("bob"),
      author: "寶哥",
      author_note: real("bob"),
    })
  }
)

test.skipIf(!url)("a dm with one's own agent is named by it", async () => {
  const { channel_id: dm } = await run<{ channel_id: string }>(
    ch.openDm,
    web.alice,
    { with: `@${TAG}bot` }
  )
  expect(await listed(web.alice, dm)).toMatchObject({
    name: "Bot",
    peer: { note: `${real("alice")} 的 agent` },
  })
})

test.skipIf(!url)(
  "leaving keeps the nickname on old messages and frees it for someone here",
  async () => {
    const c = await room()
    await send(web.bob, c, "bye")
    await rename(web.alice, c, u("bob"), "阿明")
    await run(ch.leaveChannel, web.bob, { channel_id: c })
    expect((await messages(web.alice, c))[0].author).toMatchObject({
      display_name: "阿明",
    })
    await rename(web.alice, c, u("carol"), "阿明")
    expect((await messages(web.alice, c))[0].author).toMatchObject({
      display_name: real("bob"),
    })
  }
)

test.skipIf(!url)("2 people at once cannot take the same name", async () => {
  const c = await room()
  const done = await Promise.allSettled([
    rename(web.alice, c, u("bob"), "同名"),
    rename(web.bob, c, u("carol"), "同名"),
  ])
  expect(done.filter((d) => d.status === "fulfilled")).toHaveLength(1)
  const rows = await db
    .select()
    .from(schema.chatNicknames)
    .where(
      and(
        eq(schema.chatNicknames.channelId, c),
        eq(schema.chatNicknames.nickname, "同名")
      )
    )
  expect(rows).toHaveLength(1)
})
