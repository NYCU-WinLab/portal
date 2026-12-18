import { afterAll, beforeAll, expect, mock, test } from "bun:test"
import { randomBytes } from "node:crypto"

// Stanny answering an @mention in a channel, and agents reading cards
// (issue 711), against a real, migrated Postgres named by
// INBOX_TEST_DATABASE_URL; skipped without one. Keycloak is stubbed.
const url = process.env.INBOX_TEST_DATABASE_URL
if (url) process.env.DATABASE_URL = url

const TAG = `s711${randomBytes(3).toString("hex")}`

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
const sc = await import("@/lib/actions/stanny-channel")
const { getCard } = await import("@/lib/actions/chat-card-read")
const mem = await import("@/lib/actions/stanny-memory")
const { stannyAgentId } = await import("@/lib/actions/stanny-open")

type Actor = {
  userId: string
  via: "web" | "mcp" | "api"
  tokenId?: string
  agent?: "account" | "stanny"
  agentId?: string
}
const web: Record<string, Actor> = {}
const channels: string[] = []
let wikiPath = ""
let botActor: Actor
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
  (process.env.STANNY_CHANNEL_MEMBERS = who
    .split(",")
    .map((k) => `${TAG}-${k}`)
    .join(","))

async function channel(kind: "public" | "private", by = "alice") {
  const made = await run<{ id: string }>(ch.createChannel, web[by], {
    kind,
    name: `${TAG}-${channels.length}`,
  })
  channels.push(made.id)
  return made.id
}
const say = (who: string, channel_id: string, body: string, more = {}) =>
  run<{ message_id: string }>(ch.sendChatMessage, web[who], {
    channel_id,
    body,
    ...more,
  })

/** The worker's session for this question, as an actor. */
async function session(channelId: string, messageId: string): Promise<Actor> {
  const made = await sc.startStannyChannelSession(channelId, messageId)
  if (made.limited) throw new Error("limited")
  expect(made.token).toStartWith("wst_")
  const [row] = await db
    .select({
      id: schema.stannySessions.id,
      userId: schema.stannySessions.userId,
    })
    .from(schema.stannySessions)
    .where(
      and(
        eq(schema.stannySessions.messageId, messageId),
        isNull(schema.stannySessions.revokedAt)
      )
    )
  return { userId: row.userId, via: "api", agent: "stanny", tokenId: row.id }
}

const stannyReplies = async (rootId: string) =>
  db
    .select({
      body: schema.chatMessages.body,
      root: schema.chatMessages.threadRootId,
    })
    .from(schema.chatMessages)
    .where(
      and(
        eq(schema.chatMessages.threadRootId, rootId),
        eq(schema.chatMessages.authorAgentId, (await stannyAgentId())!)
      )
    )

beforeAll(async () => {
  if (!url) return
  for (const key of ["alice", "bob", "carol"]) {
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
  const bot = await run<{ id: string }>(ag.createAgent, web.bob, {
    handle: `${TAG}bot`,
    name: "Bot",
  })
  botActor = {
    userId: web.bob.userId,
    via: "api",
    agent: "account",
    agentId: bot.id,
  }
  const [category] = await db
    .select({ slug: schema.wikiCategories.slug })
    .from(schema.wikiCategories)
    .limit(1)
  wikiPath = `${TAG}-page`
  await db.insert(schema.wikiPages).values({
    path: wikiPath,
    category: category.slug,
    title: `${TAG} 便當規則`,
    summary: "怎麼訂便當",
    body: "# 便當\n\n每週一訂。",
  })
})

afterAll(async () => {
  if (!url) return
  if (channels.length)
    await db
      .delete(schema.chatChannels)
      .where(inArray(schema.chatChannels.id, channels))
  await db.delete(schema.wikiPages).where(eq(schema.wikiPages.path, wikiPath))
  await db.delete(schema.user).where(
    inArray(
      schema.user.id,
      Object.values(web).map((p) => p.userId)
    )
  )
})

test.skipIf(!url)(
  "a session is only for a fresh question a member put to Stanny",
  async () => {
    const room = await channel("public")
    const plain = await say("alice", room, "今天誰報組會")
    const asked = await say("alice", room, "@stanny 今天誰報組會")

    process.env.STANNY_CHANNEL_MEMBERS = ""
    await refused(
      sc.startStannyChannelSession(room, asked.message_id),
      "還沒在頻道開放"
    )
    open("alice")
    await refused(
      sc.startStannyChannelSession(room, plain.message_id),
      "沒有 @小昱宏"
    )
    // Another channel's id with this message: not found.
    const other = await channel("public")
    await refused(
      sc.startStannyChannelSession(other, asked.message_id),
      "找不到"
    )
    // An agent asking: never answered, even with a mention.
    const [byBot] = await db
      .insert(schema.chatMessages)
      .values({
        channelId: room,
        seq: 999,
        authorAgentId: botActor.agentId!,
        origin: "agent",
        body: "@stanny 你好",
      })
      .returning({ id: schema.chatMessages.id })
    await db
      .insert(schema.chatMentions)
      .values({ messageId: byBot.id, agentId: (await stannyAgentId())! })
    await refused(sc.startStannyChannelSession(room, byBot.id), "只回答成員")
    // Too old.
    await db
      .update(schema.chatMessages)
      .set({ createdAt: sql`now() - interval '11 minutes'` })
      .where(eq(schema.chatMessages.id, asked.message_id))
    await refused(sc.startStannyChannelSession(room, asked.message_id), "太久")
  }
)

test.skipIf(!url)(
  "the session reads its question and answers it with a reply",
  async () => {
    open("alice")
    const room = await channel("public")
    const root = await say("bob", room, "這週誰要報？")
    const asked = await say("alice", room, "@stanny 你知道嗎", {
      thread_root_id: root.message_id,
    })
    const s = await session(room, asked.message_id)
    expect(s.userId).toBe(web.alice.userId)
    const q = await run<{
      question: { body: string }
      replying_to: { body: string } | null
      asker: { username: string }
    }>(sc.getStannyQuestion, s)
    expect(q.question.body).toBe("@stanny 你知道嗎")
    expect(q.replying_to?.body).toBe("這週誰要報？")
    expect(q.asker.username).toBe(`${TAG}-alice`)

    await run(sc.postStannyAnswer, s, { body: "我查查", client_ref: "a1" })
    const again = await run<{ duplicate: boolean }>(sc.postStannyAnswer, s, {
      body: "我查查",
      client_ref: "a1",
    })
    expect(again.duplicate).toBe(true)
    // A reply in the thread of the question, written by Stanny.
    expect(await stannyReplies(root.message_id)).toEqual([
      { body: "我查查", root: root.message_id },
    ])

    // No private memory, even for a member whose memory moved.
    process.env.STANNY_MEMORY_MEMBERS = "*"
    const memory = await run<{ private: unknown }>(mem.getStannyMemory, s)
    expect(memory.private).toBeNull()
    await refused(
      run(sc.postStannyAnswer, s, { body: "x", client_ref: "limit" }),
      "保留"
    )

    // A deleted question ends what the session may do.
    await run(ch.deleteChatMessage, web.alice, {
      message_id: asked.message_id,
    })
    await refused(run(sc.getStannyQuestion, s), "找不到")
  }
)

test.skipIf(!url)(
  "the 11th question in an hour is told why, once, and a retry is free",
  async () => {
    open("carol")
    const room = await channel("public", "carol")
    const ids: string[] = []
    for (let i = 0; i < sc.HOURLY_QUESTIONS; i++) {
      const m = await say("carol", room, `@stanny 第 ${i + 1} 題`)
      ids.push(m.message_id)
      await session(room, m.message_id)
    }
    // Asking again for one already counted is not an 11th.
    await session(room, ids[0])
    const eleventh = await say("carol", room, "@stanny 第 11 題")
    expect(
      await sc.startStannyChannelSession(room, eleventh.message_id)
    ).toEqual({ limited: true })
    expect(
      await sc.startStannyChannelSession(room, eleventh.message_id)
    ).toEqual({ limited: true })
    expect(await stannyReplies(eleventh.message_id)).toEqual([
      { body: sc.LIMIT_REPLY, root: eleventh.message_id },
    ])
  }
)

test.skipIf(!url)(
  "an agent reads a card on a message it can read, and nothing else",
  async () => {
    const room = await channel("public")
    const shown = await say(
      "alice",
      room,
      `@${TAG}bot 看這個 ${process.env.BETTER_AUTH_URL ?? "http://localhost"}/wiki/${wikiPath}`,
      { refs: [{ kind: "wiki", id: wikiPath }] }
    )
    const card = await run<{
      card: { title: string }
      object: { body: string }
      href: string
    }>(getCard, botActor, {
      message_id: shown.message_id,
      kind: "wiki",
      id: wikiPath,
    })
    expect(card.card.title).toBe(`${TAG} 便當規則`)
    expect(card.object.body).toContain("每週一訂")
    // A ref the message does not carry.
    await refused(
      run(getCard, botActor, {
        message_id: shown.message_id,
        kind: "bento",
        id: randomBytes(8).toString("hex"),
      }),
      "沒有這張卡片"
    )
    // A message in a private channel the agent and its owner are not in.
    const secret = await channel("private")
    const hidden = await say("alice", secret, "內部", {
      refs: [{ kind: "wiki", id: wikiPath }],
    })
    await refused(
      run(getCard, botActor, {
        message_id: hidden.message_id,
        kind: "wiki",
        id: wikiPath,
      }),
      "找不到"
    )
    // The agent still cannot call the get action by name.
    await refused(
      run((await import("@/lib/actions/wiki")).getWikiPage, botActor, {
        path: wikiPath,
      }),
      "agent 帳號不能用"
    )
  }
)

test.skipIf(!url)(
  "Stanny in a channel reads only lab-wide cards on its question",
  async () => {
    open("alice")
    const room = await channel("public")
    const asked = await say("alice", room, "@stanny 這頁在講什麼", {
      refs: [
        { kind: "wiki", id: wikiPath },
        { kind: "photo", id: "00000000-0000-4000-8000-000000000000" },
      ],
    })
    const other = await say("alice", room, "別的", {
      refs: [{ kind: "wiki", id: wikiPath }],
    })
    const s = await session(room, asked.message_id)
    const card = await run<{ card: { title: string } }>(getCard, s, {
      message_id: asked.message_id,
      kind: "wiki",
      id: wikiPath,
    })
    expect(card.card.title).toBe(`${TAG} 便當規則`)
    await refused(
      run(getCard, s, {
        message_id: asked.message_id,
        kind: "photo",
        id: "00000000-0000-4000-8000-000000000000",
      }),
      "頻道裡不能讀"
    )
    await refused(
      run(getCard, s, {
        message_id: other.message_id,
        kind: "wiki",
        id: wikiPath,
      }),
      "找不到"
    )
  }
)
