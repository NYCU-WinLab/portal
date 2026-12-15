import { afterAll, beforeAll, expect, mock, test } from "bun:test"
import { randomBytes } from "node:crypto"

// Chat messages in search (issue 525) against a real, migrated Postgres
// named by INBOX_TEST_DATABASE_URL; skipped without one. Every "no hit"
// below sits next to a hit for the same word by someone who may read it,
// so a broken query cannot pass by finding nothing for anyone.
const url = process.env.INBOX_TEST_DATABASE_URL
if (url) process.env.DATABASE_URL = url

const TAG = `cstest${randomBytes(3).toString("hex")}`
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
const cs = await import("@/lib/actions/chat-search")
const ag = await import("@/lib/actions/agents")
const sr = await import("@/lib/actions/search")

type Actor = {
  userId: string
  via: "web" | "mcp" | "api"
  client?: string
  agent?: "account"
  agentId?: string
}
type Hit = {
  id: string
  channel_id: string
  channel: string
  seq: number
  thread_root_id: string | null
  author: string
  snippet: string
  href: string
}
const web: Record<string, Actor> = {}
let bot: Actor
let botHandle: string
const run = <O>(action: unknown, actor: Actor, input: unknown) =>
  runAction(action as never, actor, input) as Promise<O>
const find = async (actor: Actor, query: string) =>
  (await run<{ messages: Hit[] }>(cs.searchMessages, actor, { query })).messages
const viaSearch = async (actor: Actor, query: string) =>
  (await run<{ messages: Hit[] }>(sr.search, actor, { query })).messages
const word = (key: string) => `${key}${TAG}`
const send = (actor: Actor, channel_id: string, body: string, extra = {}) =>
  run<{ message_id: string; seq: number }>(ch.sendChatMessage, actor, {
    channel_id,
    body,
    ...extra,
  })
const channel = (
  owner: string,
  kind: "public" | "private",
  members: string[]
) =>
  run<{ id: string }>(ch.createChannel, web[owner], {
    kind,
    name: `${TAG} ${kind} ${randomBytes(2).toString("hex")}`,
    members,
  })

beforeAll(async () => {
  if (!url) return
  for (const key of KEYS) {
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
  botHandle = `${TAG}bot`
  const agent = await run<{ id: string }>(ag.createAgent, web.alice, {
    handle: botHandle,
    name: "Bot",
  })
  bot = {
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
  "a private channel's words reach its members and no one else",
  async () => {
    const room = await channel("alice", "private", [`${TAG}-bob`])
    const sent = await send(web.alice, room.id, `午餐 ${word("kiwi")} 便當`)

    const [hit] = await find(web.bob, word("kiwi"))
    expect(hit.id).toBe(sent.message_id)
    expect(hit.channel).toStartWith("# ")
    expect(hit.author).toBe(`${TAG}alice`)
    expect(hit.snippet).toContain(word("kiwi"))
    expect(hit.href).toBe(`/chat/${room.id}?m=${sent.seq}`)
    // Every term must appear, in any order and case.
    expect(await find(web.bob, `便當 ${word("KIWI")}`)).toHaveLength(1)
    expect(await find(web.bob, `${word("kiwi")} 披薩`)).toHaveLength(0)

    expect(await find(web.carol, word("kiwi"))).toHaveLength(0)
    // The portal search gives the same answer.
    expect((await viaSearch(web.bob, word("kiwi"))).map((h) => h.id)).toEqual([
      sent.message_id,
    ])
    expect(await viaSearch(web.carol, word("kiwi"))).toHaveLength(0)
  }
)

test.skipIf(!url)(
  "a public channel is searched only after joining it",
  async () => {
    const room = await channel("alice", "public", [])
    await send(web.alice, room.id, `open ${word("plum")}`)
    expect(await find(web.alice, word("plum"))).toHaveLength(1)
    expect(await find(web.dave, word("plum"))).toHaveLength(0)
    await run(ch.joinChannel, web.dave, { channel_id: room.id })
    expect(await find(web.dave, word("plum"))).toHaveLength(1)
  }
)

test.skipIf(!url)(
  "an agent finds only its own channels, not its owner's",
  async () => {
    const room = await channel("alice", "private", [`${TAG}-bob`])
    const root = await send(web.bob, room.id, `topic ${word("fig")}`)
    await send(web.bob, room.id, `reply ${word("fig")} two`, {
      thread_root_id: root.message_id,
    })
    expect(await find(web.alice, word("fig"))).toHaveLength(2)
    expect(await find(bot, word("fig"))).toHaveLength(0)

    // A thread granted to the agent opens that thread, not a search of
    // the channel.
    await db.insert(schema.agentThreads).values({
      agentId: bot.agentId!,
      threadRootId: root.message_id,
      channelId: room.id,
    })
    expect(await find(bot, word("fig"))).toHaveLength(0)

    await run(ch.addChannelMembers, web.alice, {
      channel_id: room.id,
      members: [`@${botHandle}`],
    })
    const hits = await find(bot, word("fig"))
    expect(hits).toHaveLength(2)
    const reply = hits.find((h) => h.thread_root_id)!
    expect(reply.href).toBe(
      `/chat/${room.id}?thread=${root.message_id}&m=${reply.seq}`
    )

    // The general search stays a member's tool.
    const error = await run(sr.search, bot, { query: word("fig") }).then(
      () => null,
      (e: unknown) => e
    )
    expect(error).toBeInstanceOf(Refusal)
  }
)

test.skipIf(!url)(
  "a direct message shows who it is with; deleted messages and wildcards find nothing",
  async () => {
    const dm = await run<{ channel_id: string }>(ch.openDm, web.carol, {
      with: `${TAG}-dave`,
    })
    const gone = await send(web.carol, dm.channel_id, `secret ${word("lime")}`)
    await send(web.carol, dm.channel_id, `kept ${word("lime")} 100%_off`)
    const [hit] = await find(web.dave, word("lime"))
    expect(hit.channel).toBe(`${TAG}carol`)
    expect(await find(web.bob, word("lime"))).toHaveLength(0)

    await run(ch.deleteChatMessage, web.carol, { message_id: gone.message_id })
    expect(await find(web.dave, word("lime"))).toHaveLength(1)

    // % and _ match only themselves.
    expect(await find(web.dave, `${word("lime")} %_`)).toHaveLength(1)
    expect(await find(web.dave, `${word("lime")} _%`)).toHaveLength(0)
  }
)

test("a snippet is cut around the first hit", () => {
  const body = `${"a".repeat(100)} needle ${"b".repeat(200)}`
  const s = cs.snippetOf(body, ["needle"])
  expect(s.startsWith("…")).toBe(true)
  expect(s.endsWith("…")).toBe(true)
  expect(s).toContain("needle")
  expect(cs.snippetOf("short  text", ["x"])).toBe("short text")
})
