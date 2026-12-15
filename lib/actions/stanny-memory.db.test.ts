import { afterAll, beforeAll, expect, mock, test } from "bun:test"
import { randomBytes } from "node:crypto"

// Stanny's memory (issue 596) against a real, migrated Postgres named by
// INBOX_TEST_DATABASE_URL; skipped without one. Keycloak is stubbed.
const url = process.env.INBOX_TEST_DATABASE_URL
if (url) process.env.DATABASE_URL = url

const TAG = `smtest${randomBytes(3).toString("hex")}`
// Keycloak subjects: "tester" is in the /system group (a test account).
const subs: Record<string, string> = {}
for (const key of ["alice", "bob", "carol", "tester"])
  subs[key] = `${TAG}-sub-${key}`
process.env.STANNY_MEMORY_MEMBERS = "*"

if (url) {
  const keycloak = await import("@/lib/keycloak")
  mock.module("@/lib/keycloak", () => ({
    ...keycloak,
    systemAccountIds: async () => new Set([subs.tester]),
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
const sm = await import("@/lib/actions/stanny-memory")

type Actor = {
  userId: string
  via: "web" | "mcp" | "api"
  tokenId?: string
  agent?: "account" | "stanny"
  agentId?: string
}
type Memory = {
  scope: string
  public: { id: string; fact: string; author: string; mine: boolean }[]
  private: null | {
    facts: { id: string; fact: string }[]
    episodes: { id: string; summary: string; surface: string }[]
    digests: { level: string; key: string }[]
    reflection: string | null
    bond: Record<string, unknown>
  }
}
type Budget = { usd: number; member_today_usd: number; claude_allowed: boolean }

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
const memory = (actor: Actor) => run<Memory>(sm.getStannyMemory, actor)

/** A Stanny session for this member on this surface. */
async function session(
  who: string,
  surface: "voice" | "dm" | "channel" | "meeting"
): Promise<Actor> {
  const [row] = await db
    .insert(schema.stannySessions)
    .values({
      userId: web[who].userId,
      tokenHash: randomBytes(16).toString("hex"),
      room: `${TAG}-${surface}`,
      surface,
      expiresAt: new Date(Date.now() + 3600_000),
    })
    .returning({ id: schema.stannySessions.id })
  return {
    userId: web[who].userId,
    via: "api",
    agent: "stanny",
    tokenId: row.id,
  }
}

beforeAll(async () => {
  if (!url) return
  for (const key of ["alice", "bob", "carol", "tester"]) {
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
    await db.insert(schema.account).values({
      accountId: subs[key],
      providerId: "keycloak",
      userId: row.id,
      updatedAt: new Date(),
    })
  }
})

afterAll(async () => {
  if (!url) return
  const ids = Object.values(web).map((p) => p.userId)
  // Usage outlives its member (set null), so it goes first by hand.
  await db
    .delete(schema.stannyUsage)
    .where(inArray(schema.stannyUsage.userId, ids))
  await db.delete(schema.user).where(inArray(schema.user.id, ids))
})

test.skipIf(!url)("private memory stays with its member", async () => {
  await run(sm.rememberStannyFact, web.alice, {
    fact: "喜歡拉麵",
    importance: 4,
  })
  await run(sm.rememberStannyFact, web.alice, {
    fact: "週五實驗室聚餐",
    public: true,
  })
  const mine = await memory(web.alice)
  expect(mine.private!.facts.map((f) => f.fact)).toEqual(["喜歡拉麵"])
  expect(mine.public.find((f) => f.fact === "週五實驗室聚餐")?.mine).toBe(true)

  const bobs = await memory(web.bob)
  expect(bobs.private!.facts).toEqual([])
  const shared = bobs.public.find((f) => f.fact === "週五實驗室聚餐")!
  expect(shared.author).toBe(`${TAG}alice`)
  expect(shared.mine).toBe(false)
  expect(JSON.stringify(bobs)).not.toContain("喜歡拉麵")
})

test.skipIf(!url)("closed to members not yet moved", async () => {
  process.env.STANNY_MEMORY_MEMBERS = `${TAG}-alice, someone`
  try {
    await memory(web.alice)
    await refused(memory(web.bob), "還在搬家")
    await refused(memory(await session("bob", "dm")), "還在搬家")
    process.env.STANNY_MEMORY_MEMBERS = ""
    await refused(memory(web.alice), "還在搬家")
  } finally {
    process.env.STANNY_MEMORY_MEMBERS = "*"
  }
})

test.skipIf(!url)(
  "test accounts and people never hear each other's public facts",
  async () => {
    await run(sm.rememberStannyFact, web.tester, {
      fact: "測試用公開事",
      public: true,
    })
    const person = await memory(web.bob)
    expect(person.public.some((f) => f.fact === "測試用公開事")).toBe(false)
    expect(person.public.some((f) => f.fact === "週五實驗室聚餐")).toBe(true)
    const tester = await memory(web.tester)
    expect(tester.public.map((f) => f.fact)).toEqual(["測試用公開事"])
  }
)

test.skipIf(!url)("one member keeps 5 public facts", async () => {
  for (let i = 0; i < sm.PUBLIC_LIMIT + 2; i++)
    await run(sm.rememberStannyFact, web.tester, {
      fact: `公開 ${i}`,
      public: true,
    })
  const own = (await memory(web.tester)).public
  expect(own).toHaveLength(sm.PUBLIC_LIMIT)
  expect(own[0].fact).toBe(`公開 ${sm.PUBLIC_LIMIT + 1}`)
})

test.skipIf(!url)("the session's surface decides the scope", async () => {
  for (const surface of ["voice", "dm"] as const) {
    const m = await memory(await session("alice", surface))
    expect(m.private!.facts.map((f) => f.fact)).toContain("喜歡拉麵")
  }
  for (const surface of ["channel", "meeting"] as const) {
    const m = await memory(await session("alice", surface))
    expect(m.private).toBeNull()
    expect(JSON.stringify(m)).not.toContain("喜歡拉麵")
  }
  const channel = await session("alice", "channel")
  await refused(
    run(sm.rememberStannyFact, channel, { fact: "秘密" }),
    "只能記公開"
  )
  await refused(run(sm.forgetStannyMemory, channel, { all: true }), "不能刪")
  await refused(run(sm.addStannyEpisode, channel, { summary: "x" }), "不能寫")
})

test.skipIf(!url)("a session of one member never reaches another", async () => {
  const bobDm = await session("bob", "dm")
  // The token belongs to bob: claiming alice with it finds no session.
  await refused(
    memory({ ...bobDm, userId: web.alice.userId }),
    "找不到這個 Stanny 連線"
  )
})

test.skipIf(!url)(
  "agent accounts and service keys cannot read it",
  async () => {
    const bot: Actor = {
      ...web.alice,
      via: "mcp",
      agent: "account",
      agentId: web.alice.userId,
    }
    await refused(memory(bot), "agent")
    await refused(
      run(sm.getStannyMemory, {
        ...web.alice,
        via: "api",
        service: "x",
      } as Actor),
      "只有成員自己和 Stanny"
    )
  }
)

test.skipIf(!url)("only Stanny writes summaries", async () => {
  await refused(
    run(sm.addStannyEpisode, web.carol, { summary: "x" }),
    "只有 Stanny"
  )
  await refused(
    run(sm.saveStannyProfile, web.carol, { reflection: "x" }),
    "只有 Stanny"
  )
  await refused(
    run(sm.recordStannyUsage, web.carol, {
      model: "claude-sonnet-5-5",
      input_tokens: 1,
      output_tokens: 1,
    }),
    "只有 Stanny"
  )
})

test.skipIf(!url)(
  "forgetting an episode drops what was built on it",
  async () => {
    const dm = await session("carol", "dm")
    const ep = await run<{ id: string; day: string }>(sm.addStannyEpisode, dm, {
      summary: "聊了期末考",
    })
    const day = new Date(`${ep.day}T00:00:00Z`)
    const monday = new Date(
      day.getTime() - ((day.getUTCDay() + 6) % 7) * 86400_000
    )
      .toISOString()
      .slice(0, 10)
    await run(sm.saveStannyProfile, dm, {
      reflection: "他在準備期末考",
      bond: { points: 3 },
      digests: [
        { level: "week", key: monday, text: "這週聊期末考" },
        { level: "month", key: ep.day.slice(0, 7), text: "這個月聊期末考" },
        { level: "week", key: "2020-01-06", text: "很久以前" },
      ],
    })
    let m = await memory(web.carol)
    expect(m.private!.episodes.map((e) => [e.summary, e.surface])).toEqual([
      ["聊了期末考", "dm"],
    ])
    expect(m.private!.digests).toHaveLength(3)
    expect(m.private!.reflection).toBe("他在準備期末考")

    await run(sm.forgetStannyMemory, web.carol, { episode_id: ep.id })
    m = await memory(web.carol)
    expect(m.private!.episodes).toEqual([])
    expect(m.private!.digests.map((d) => d.key)).toEqual(["2020-01-06"])
    expect(m.private!.reflection).toBeNull()
    // The closeness level is not memory of what was said.
    expect(m.private!.bond).toEqual({ points: 3 })
  }
)

test.skipIf(!url)("a week rolls into the month of its Monday", async () => {
  // 2026-12-01 is a Tuesday: its week starts 2026-11-30 and rolled into
  // 2026-11, beside the week of 2026-11-23.
  const [ep] = await db
    .insert(schema.stannyEpisodes)
    .values({
      userId: web.carol.userId,
      surface: "voice",
      summary: "跨月",
      day: "2026-12-01",
    })
    .returning({ id: schema.stannyEpisodes.id })
  await run(sm.saveStannyProfile, await session("carol", "voice"), {
    digests: [
      { level: "week", key: "2026-11-23", text: "前一週", rolled: true },
      { level: "week", key: "2026-11-30", text: "跨月那週", rolled: true },
      { level: "month", key: "2026-11", text: "十一月" },
      { level: "month", key: "2026-12", text: "十二月" },
    ],
  })
  await run(sm.forgetStannyMemory, web.carol, { episode_id: ep.id })
  const digests = (await memory(web.carol)).private!.digests as {
    level: string
    key: string
    rolled: boolean
  }[]
  const left = digests.filter((d) => d.key.startsWith("2026-1"))
  expect(left.map((d) => [d.level, d.key, d.rolled])).toEqual([
    ["month", "2026-12", false],
    ["week", "2026-11-23", false],
  ])
})

test.skipIf(!url)(
  "someone else's public fact is not theirs to delete",
  async () => {
    const fact = (await memory(web.bob)).public.find(
      (f) => f.fact === "週五實驗室聚餐"
    )!
    await refused(
      run(sm.forgetStannyMemory, web.bob, { fact_id: fact.id }),
      "不是你的"
    )
    await run(sm.forgetStannyMemory, web.alice, { fact_id: fact.id })
    expect((await memory(web.bob)).public.some((f) => f.id === fact.id)).toBe(
      false
    )
  }
)

test.skipIf(!url)("forgetting everything keeps the bond", async () => {
  const dm = await session("bob", "dm")
  await run(sm.rememberStannyFact, dm, { fact: "養貓" })
  await run(sm.saveStannyProfile, dm, { bond: { points: 9 } })
  await run(sm.forgetStannyMemory, web.bob, { all: true })
  const m = await memory(web.bob)
  expect(m.private!.facts).toEqual([])
  expect(m.private!.bond).toEqual({ points: 9 })
})

test.skipIf(!url)("keeps the most important 100 private facts", async () => {
  const dm = await session("carol", "dm")
  await run(sm.rememberStannyFact, dm, { fact: "最重要", importance: 5 })
  for (let i = 0; i < sm.FACT_LIMIT; i++)
    await run(sm.rememberStannyFact, dm, { fact: `小事 ${i}`, importance: 1 })
  const facts = (await memory(web.carol)).private!.facts
  expect(facts).toHaveLength(sm.FACT_LIMIT)
  expect(facts[0].fact).toBe("最重要")
  expect(facts.some((f) => f.fact === "小事 0")).toBe(false)
})

test.skipIf(!url)(
  "usage is priced by the portal and capped per day",
  async () => {
    const dm = await session("alice", "dm")
    const one = await run<Budget>(sm.recordStannyUsage, dm, {
      model: "claude-sonnet-5-5",
      input_tokens: 1000,
      cache_read_tokens: 8000,
      output_tokens: 250,
    })
    // 1000 x $2 + 8000 x $0.10 + 250 x $10, per million.
    expect(one.usd).toBeCloseTo(0.0053, 6)
    expect(one.claude_allowed).toBe(true)
    // The lab's own model is free.
    const free = await run<Budget>(sm.recordStannyUsage, dm, {
      model: "qwen3.8-27b-fp8",
      input_tokens: 9_000_000 / 9,
      output_tokens: 1000,
    })
    expect(free.usd).toBe(0)
    const over = await run<Budget>(sm.recordStannyUsage, dm, {
      model: "claude-opus-5-5",
      input_tokens: 0,
      output_tokens: 25_000,
    })
    expect(over.member_today_usd).toBeGreaterThan(sm.DAY_CAP_USD)
    expect(over.claude_allowed).toBe(false)
    // Bob's own day is untouched.
    const bob = await run<Budget>(sm.getStannyBudget, web.bob)
    expect(bob.member_today_usd).toBe(0)
  }
)

test.skipIf(!url)("the monthly limit holds for everyone", async () => {
  const [row] = await db
    .insert(schema.stannyUsage)
    .values({
      userId: web.carol.userId,
      surface: "voice",
      model: "claude-opus-5-5",
      inputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      outputTokens: 0,
      usd: String(sm.MONTH_CAP_USD),
    })
    .returning({ id: schema.stannyUsage.id })
  try {
    const bob = await run<Budget>(sm.getStannyBudget, web.bob)
    expect(bob.member_today_usd).toBe(0)
    expect(bob.claude_allowed).toBe(false)
  } finally {
    await db.delete(schema.stannyUsage).where(eq(schema.stannyUsage.id, row.id))
  }
})

test("prices: only the lab's own model is free, anything unknown costs as Opus", () => {
  const t = {
    input_tokens: 1_000_000,
    cache_write_5m_tokens: 0,
    cache_write_1h_tokens: 0,
    cache_read_tokens: 0,
    output_tokens: 0,
  }
  expect(sm.priceOf("claude-sonnet-5-5-20261101", t)).toBe(2)
  expect(sm.priceOf("anthropic/claude-sonnet-5-5", t)).toBe(2)
  expect(sm.priceOf("claude-new-model", t)).toBe(4)
  expect(sm.priceOf("some-other-model", t)).toBe(4)
  expect(sm.priceOf("qwen3.8-27b-fp8", t)).toBe(0)
})
