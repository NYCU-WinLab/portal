import { afterAll, beforeAll, expect, mock, test } from "bun:test"
import { randomBytes } from "node:crypto"

// Reactions (issue 567) against a real, migrated Postgres named by
// INBOX_TEST_DATABASE_URL; skipped without one. Keycloak is stubbed.
const url = process.env.INBOX_TEST_DATABASE_URL
if (url) process.env.DATABASE_URL = url

const TAG = `rxtest${randomBytes(3).toString("hex")}`
const u = (key: string) => `${TAG}-${key}`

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
const { and, count, eq, inArray } = await import("drizzle-orm")
const schema = await import("@/lib/db/schema")
const { Refusal, runAction } = await import("@/lib/actions/define")
const ch = await import("@/lib/actions/chat")
const rx = await import("@/lib/actions/chat-reactions")
const ag = await import("@/lib/actions/agents")
const ev = await import("@/lib/actions/inbox-events")

type Actor = {
  userId: string
  via: "web" | "mcp" | "api"
  agent?: "account" | "stanny"
  agentId?: string
}
type Reactions = {
  reactions: {
    emoji: string
    count: number
    mine: boolean
    people: { kind: string; id: string; label: string; note: string | null }[]
  }[]
}
const web: Record<string, Actor> = {}
let bot: Actor
const run = <O>(action: unknown, actor: Actor, input: unknown) =>
  runAction(action as never, actor, input) as Promise<O>
async function refused(promise: Promise<unknown>, text: string) {
  const error = await promise.then(
    () => null,
    (e: unknown) => e
  )
  expect(error).toBeInstanceOf(Refusal)
  expect(String(error)).toContain(text)
}

const add = (actor: Actor, message_id: string, emoji: string) =>
  run<Reactions>(rx.addMessageReaction, actor, { message_id, emoji })
const remove = (actor: Actor, message_id: string, emoji: string) =>
  run<Reactions>(rx.removeMessageReaction, actor, { message_id, emoji })
const list = (actor: Actor, message_id: string) =>
  run<Reactions>(rx.listMessageReactions, actor, { message_id })
const channel = (kind: "public" | "private", members: string[]) =>
  run<{ id: string }>(ch.createChannel, web.alice, {
    kind,
    name: `${TAG} ${randomBytes(2).toString("hex")}`,
    members,
  })
const send = async (actor: Actor, channel_id: string, body = "hi") =>
  (
    await run<{ message_id: string }>(ch.sendChatMessage, actor, {
      channel_id,
      body,
    })
  ).message_id
const reactionEvents = async (messageId: string) =>
  db
    .select()
    .from(schema.inboxEvents)
    .where(
      and(
        eq(schema.inboxEvents.messageId, messageId),
        eq(schema.inboxEvents.type, "chat.reaction.updated")
      )
    )
const rowsOn = async (messageId: string) =>
  (
    await db
      .select({ n: count() })
      .from(schema.chatReactions)
      .where(eq(schema.chatReactions.messageId, messageId))
  )[0].n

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
  const agent = await run<{ id: string }>(ag.createAgent, web.alice, {
    handle: `${TAG}bot`,
    name: "Bot",
  })
  bot = {
    userId: web.alice.userId,
    via: "mcp",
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

test.skipIf(!url)("add, join in, take back", async () => {
  const c = await channel("private", [u("bob")])
  const id = await send(web.alice, c.id)
  await add(web.alice, id, "👍")
  await add(web.bob, id, "🎉")
  expect((await add(web.bob, id, "👍")).reactions).toMatchObject([
    { emoji: "👍", count: 2, mine: true },
    { emoji: "🎉", count: 1, mine: true },
  ])
  expect((await remove(web.alice, id, "👍")).reactions).toMatchObject([
    { emoji: "🎉", mine: false },
    { emoji: "👍", count: 1, mine: false },
  ])
  const { messages } = await run<{
    messages: ({ id: string } & Reactions)[]
  }>(ch.listMessages, web.bob, { channel_id: c.id })
  expect(messages[0].reactions).toEqual((await list(web.bob, id)).reactions)
})

test.skipIf(!url)("the same emoji twice is one, in any spelling", async () => {
  const c = await channel("private", [u("bob")])
  const id = await send(web.alice, c.id)
  await add(web.alice, id, "❤")
  const { reactions } = await add(web.alice, id, "❤️")
  expect(reactions).toMatchObject([{ emoji: "❤️", count: 1 }])
  // Only the first one told anybody: alice's and bob's pages.
  expect(await reactionEvents(id)).toHaveLength(2)
  await refused(add(web.alice, id, "好"), "1 個 emoji")
  await refused(add(web.alice, id, "👍👍"), "1 個 emoji")
})

test.skipIf(!url)("at most 20 different emoji, also at once", async () => {
  const c = await channel("private", [u("bob")])
  const id = await send(web.alice, c.id)
  const many = [..."😀😃😄😁😆😅😂🙂🙃😉😊😇😍😘😗😚😙😋😛😜😝🤑🤗🤭"]
  const done = await Promise.allSettled(many.map((e) => add(web.alice, id, e)))
  expect(done.filter((d) => d.status === "fulfilled")).toHaveLength(20)
  const { reactions } = await list(web.alice, id)
  expect(reactions).toHaveLength(20)
  // One that is there can still be joined.
  await add(web.bob, id, reactions[0].emoji)
})

test.skipIf(!url)("nothing becomes unread and no agent is told", async () => {
  const c = await channel("private", [u("bob"), `${TAG}bot`])
  const id = await send(web.alice, c.id)
  await run(ch.markChannelRead, web.bob, { channel_id: c.id })
  const unread = () => run(ch.getUnread, web.bob, {})
  const before = await unread()
  await add(web.alice, id, "👀")
  expect(await unread()).toEqual(before)
  const rows = await reactionEvents(id)
  expect(rows.map((r) => r.userId).sort()).toEqual(
    [web.alice.userId, web.bob.userId].sort()
  )
  // The event names the message, not its author or text.
  const events = await ev.eventsAfter(
    web.bob.userId,
    rows.find((r) => r.userId === web.bob.userId)!.id - 1,
    1,
    { chat: true }
  )
  expect(events[0]).toMatchObject({
    type: "chat.reaction.updated",
    from: null,
    excerpt: "",
    chat: { channel_id: c.id, message_id: id },
  })
})

test.skipIf(!url)("an agent reacts only as itself", async () => {
  const c = await channel("private", [u("bob"), `${TAG}bot`])
  const id = await send(web.bob, c.id)
  const { reactions } = await add(bot, id, "🙏")
  expect(reactions[0].people).toMatchObject([
    {
      kind: "agent",
      id: bot.agentId,
      label: "Bot",
      note: `${TAG}alice 的 agent`,
    },
  ])
  // Its owner has not reacted, and cannot take the agent's back.
  expect((await remove(web.alice, id, "🙏")).reactions).toMatchObject([
    { emoji: "🙏", count: 1, mine: false },
  ])
  expect((await list(bot, id)).reactions[0].mine).toBe(true)
  for (const actor of [
    { ...web.alice, via: "mcp" as const },
    { ...web.alice, via: "api" as const },
    { ...web.alice, agent: "stanny" as const },
  ]) {
    await refused(add(actor, id, "👍"), "register_agent")
    await refused(remove(actor, id, "👍"), "register_agent")
  }
  // Reading is open to them.
  await list({ ...web.alice, via: "mcp" }, id)
})

test.skipIf(!url)("only where the message can be read", async () => {
  const hidden = await channel("private", [u("bob")])
  const id = await send(web.alice, hidden.id)
  await add(web.alice, id, "👍")
  for (const actor of [web.carol, bot]) {
    await refused(add(actor, id, "👍"), "找不到這則訊息")
    await refused(remove(actor, id, "👍"), "找不到這則訊息")
    await refused(list(actor, id), "找不到這則訊息")
  }
  // A public channel is readable by all; reacting does not join it.
  const open = await channel("public", [])
  const seen = await send(web.alice, open.id)
  await add(web.carol, seen, "👍")
  expect(
    await run<{ joined: boolean }>(ch.getChannel, web.carol, {
      channel_id: open.id,
    })
  ).toMatchObject({ joined: false })
})

test.skipIf(!url)("an archived channel is read-only", async () => {
  const c = await channel("private", [u("bob")])
  const id = await send(web.alice, c.id)
  await add(web.alice, id, "👍")
  await db
    .update(schema.chatChannels)
    .set({ archivedAt: new Date() })
    .where(eq(schema.chatChannels.id, c.id))
  await refused(add(web.bob, id, "👍"), "封存")
  await refused(remove(web.alice, id, "👍"), "封存")
  expect((await list(web.bob, id)).reactions).toHaveLength(1)
})

test.skipIf(!url)("a deleted message loses its reactions", async () => {
  const c = await channel("private", [u("bob")])
  const id = await send(web.alice, c.id)
  await add(web.bob, id, "👍")
  await run(ch.deleteChatMessage, web.alice, { message_id: id })
  expect(await rowsOn(id)).toBe(0)
  await refused(add(web.bob, id, "👍"), "找不到這則訊息")
})
