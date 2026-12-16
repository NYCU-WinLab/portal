import { afterAll, beforeAll, expect, mock, test } from "bun:test"
import { randomBytes } from "node:crypto"

// Polls (issue 692) against a real, migrated Postgres named by
// INBOX_TEST_DATABASE_URL; skipped without one. Keycloak is stubbed.
const url = process.env.INBOX_TEST_DATABASE_URL
if (url) process.env.DATABASE_URL = url

const TAG = `polltest${randomBytes(3).toString("hex")}`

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
const { and, eq, inArray, like, sql } = await import("drizzle-orm")
const schema = await import("@/lib/db/schema")
const { Refusal, runAction } = await import("@/lib/actions/define")
const ch = await import("@/lib/actions/chat")
const polls = await import("@/lib/actions/chat-polls")
const ag = await import("@/lib/actions/agents")
const ev = await import("@/lib/actions/inbox-events")

type Actor = {
  userId: string
  via: "web" | "mcp"
  agent?: "account"
  agentId?: string
}
type Poll = import("@/lib/actions/message-polls").ShownPoll
type Posted = { message_id: string; duplicate: boolean; poll: Poll }
const web: Record<string, Actor> = {}
let bot: Actor
let room: string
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

const create = (actor: Actor, more: object = {}) =>
  run<Posted>(polls.createPoll, actor, {
    channel_id: room,
    question: "午餐吃什麼",
    options: ["咖哩飯", "牛肉麵", "沙拉"],
    ...more,
  })
const vote = (actor: Actor, message_id: string, option_ids: string[]) =>
  run<{ poll: Poll }>(polls.votePoll, actor, { message_id, option_ids })
const close = (actor: Actor, message_id: string) =>
  run<{ poll: Poll }>(polls.closePoll, actor, { message_id })
const read = async (actor: Actor, id: string) =>
  (
    await run<{ messages: { id: string; body: string; poll: Poll | null }[] }>(
      ch.listMessages,
      actor,
      { channel_id: room, limit: 200 }
    )
  ).messages.find((m) => m.id === id)!
const counts = (poll: Poll) => poll.options.map((o) => o.count)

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
  const made = await run<{ id: string }>(ch.createChannel, web.alice, {
    kind: "private",
    name: TAG,
    members: [`${TAG}-bob`, `${TAG}bot`],
  })
  room = made.id
})

afterAll(async () => {
  if (!url) return
  await db.delete(schema.chatChannels).where(eq(schema.chatChannels.id, room))
  await db.delete(schema.user).where(like(schema.user.email, `%@${TAG}.test`))
})

test.skipIf(!url)(
  "one choice: a new one replaces it, none takes it back",
  async () => {
    const { message_id: id, poll } = await create(web.alice)
    const [a, b] = poll.options.map((o) => o.id)
    expect(poll.options.map((o) => o.text)).toEqual([
      "咖哩飯",
      "牛肉麵",
      "沙拉",
    ])
    await vote(web.alice, id, [a])
    expect(counts((await vote(web.bob, id, [a])).poll)).toEqual([2, 0, 0])
    await refused(vote(web.bob, id, [a, b]), "只能選 1 個")
    expect(counts((await vote(web.bob, id, [b])).poll)).toEqual([1, 1, 0])
    const seen = await read(web.bob, id)
    expect(seen.body).toBe("午餐吃什麼")
    expect(seen.poll!.voters).toBe(2)
    expect(seen.poll!.options.map((o) => o.mine)).toEqual([false, true, false])
    expect(seen.poll!.options[0].people.map((p) => p.id)).toEqual([
      web.alice.userId,
    ])
    expect((await vote(web.bob, id, [])).poll.voters).toBe(1)
  }
)

test.skipIf(!url)("several choices count each voter once", async () => {
  const { message_id: id, poll } = await create(web.alice, { multiple: true })
  const [a, b, c] = poll.options.map((o) => o.id)
  await vote(web.alice, id, [a, b])
  const { poll: now } = await vote(web.alice, id, [b, c, c])
  expect(counts(now)).toEqual([0, 1, 1])
  expect(now.voters).toBe(1)
})

test.skipIf(!url)("closes by its time, and by its author only", async () => {
  await refused(
    create(web.alice, { closes_at: "2020-01-01T00:00:00+08:00" }),
    "已經過了"
  )
  const timed = await create(web.alice, {
    closes_at: new Date(Date.now() + 3600_000).toISOString(),
  })
  const option = timed.poll.options[0].id
  expect(timed.poll.closed).toBe(false)
  await vote(web.bob, timed.message_id, [option])
  await db
    .update(schema.chatPolls)
    .set({ closesAt: sql`now() - interval '1 second'` })
    .where(eq(schema.chatPolls.messageId, timed.message_id))
  await refused(vote(web.bob, timed.message_id, []), "已截止")
  const after = (await read(web.bob, timed.message_id)).poll!
  expect([after.closed, after.voters]).toEqual([true, 1])

  const open = await create(web.alice)
  await refused(close(web.bob, open.message_id), "只有發起人")
  await refused(close(bot, open.message_id), "只有發起人")
  expect((await close(web.alice, open.message_id)).poll.closed).toBe(true)
  expect((await close(web.alice, open.message_id)).poll.closed).toBe(true)
  await refused(
    vote(web.alice, open.message_id, [open.poll.options[0].id]),
    "已截止"
  )
})

test.skipIf(!url)("outsiders, agents and other polls' options", async () => {
  const one = await create(web.alice)
  const two = await create(web.alice)
  const option = one.poll.options[0].id
  await refused(vote(web.carol, one.message_id, [option]), "找不到這個投票")
  await refused(vote(web.bob, two.message_id, [option]), "找不到這個選項")
  await refused(vote(bot, one.message_id, [option]), "agent")
  // An agent posts and closes its own.
  const its = await create(bot)
  await refused(close(web.alice, its.message_id), "只有發起人")
  expect((await close(bot, its.message_id)).poll.closed).toBe(true)
  await refused(create(web.alice, { options: ["A", "A"] }), "重複")
})

test.skipIf(!url)(
  "a retry posts once; no edit; deleting takes the votes",
  async () => {
    const client_ref = `${TAG}-ref`
    const first = await create(web.alice, { client_ref })
    const again = await create(web.alice, { client_ref })
    expect([again.message_id, again.duplicate]).toEqual([
      first.message_id,
      true,
    ])
    expect(again.poll.options).toHaveLength(3)
    await refused(
      run(ch.editChatMessage, web.alice, {
        message_id: first.message_id,
        body: "晚餐",
      }),
      "投票不能改"
    )
    await vote(web.bob, first.message_id, [first.poll.options[0].id])
    await run(ch.deleteChatMessage, web.alice, { message_id: first.message_id })
    expect((await read(web.bob, first.message_id)).poll).toBeNull()
    expect(
      await db
        .select()
        .from(schema.chatPollVotes)
        .where(
          inArray(
            schema.chatPollVotes.optionId,
            first.poll.options.map((o) => o.id)
          )
        )
    ).toHaveLength(0)
    await refused(
      vote(web.bob, first.message_id, [first.poll.options[0].id]),
      "找不到這個投票"
    )
  }
)

test.skipIf(!url)(
  "a vote reaches members' pages and no agent, once",
  async () => {
    const { message_id: id, poll } = await create(web.alice)
    await vote(web.bob, id, [poll.options[0].id])
    await vote(web.bob, id, [poll.options[0].id])
    const rows = await db
      .select()
      .from(schema.inboxEvents)
      .where(
        and(
          eq(schema.inboxEvents.messageId, id),
          eq(schema.inboxEvents.type, "chat.poll.updated")
        )
      )
    expect(rows.map((r) => r.userId).sort()).toEqual(
      [web.alice.userId, web.bob.userId].sort()
    )
    const told = await ev.eventsAfter(web.alice.userId, rows[0].id - 5, 100, {
      chat: true,
    })
    expect(told.find((e) => e.type === "chat.poll.updated")).toMatchObject({
      from: null,
      excerpt: "",
      chat: { channel_id: room, message_id: id },
    })
  }
)
