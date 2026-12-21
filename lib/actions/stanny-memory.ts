import { and, asc, desc, eq, sql } from "drizzle-orm"
import { z } from "zod"

import { isAdmin } from "@/lib/actions/authz"
import { systemAccountIds } from "@/lib/keycloak"
import { type Actor, defineAction, Refusal } from "@/lib/actions/define"
import { db } from "@/lib/db"
import {
  account,
  stannyDigests,
  stannyEpisodes,
  stannyFacts,
  stannyProfiles,
  stannySessions,
  stannyUsage,
  user,
} from "@/lib/db/schema"

// Stanny's memory (issue 596): one store that voice (/stanny, chat calls),
// the chat dm and meetings read through these actions, keyed by the portal
// member. A member reads and deletes their own memory here, on a page or
// through MCP. Stanny reaches it with a session credential (wst_) for one
// member, and the session's surface decides the scope, here rather than in
// Stanny's code: voice and the dm get the member's private memory, a
// channel gets public memory only.

/** Facts a member keeps; past it the least important, oldest go first. */
export const FACT_LIMIT = 100
/** Public facts the prompt reads, newest first. */
const PUBLIC_IN_PROMPT = 40
/** Public facts one member keeps, so nobody pushes out everyone else's. */
export const PUBLIC_LIMIT = 5
/** Episodes returned: the prompt uses the last few, recall the rest. */
const EPISODES_BACK = 60

/** Loki 12-15: US$0.5 per member per day, US$150 a month for the lab. */
export const DAY_CAP_USD = 0.5
export const MONTH_CAP_USD = 150

// USD per million tokens (platform.claude.com pricing, 2026-12-15): input,
// cache write for 5 minutes, cache write for an hour, cache read, output.
// A model not listed is charged as Opus, so a new one never runs free;
// only the lab's own models on llm.winlab.tw are free, by name.
const PRICES: Record<string, [number, number, number, number, number]> = {
  "claude-sonnet-5-5": [2, 2.5, 4, 0.1, 10],
  "claude-opus-5-5": [4, 5, 8, 0.2, 20],
  "claude-haiku-5-5": [0.1, 0.125, 0.2, 0.01, 0.5],
}
const FALLBACK_PRICE = PRICES["claude-opus-5-5"]
const FREE_MODELS = new Set(["qwen3.8-27b-fp8"])

export type Tokens = {
  input_tokens: number
  cache_write_5m_tokens: number
  cache_write_1h_tokens: number
  cache_read_tokens: number
  output_tokens: number
}

/** What one model call cost in USD. "anthropic/claude-…" and dated ids
 * price as their model. */
export function priceOf(model: string, t: Tokens) {
  if (FREE_MODELS.has(model)) return 0
  const id = model.replace(/^anthropic\//, "").replace(/-\d{8}$/, "")
  const p = PRICES[id] ?? FALLBACK_PRICE
  return (
    (t.input_tokens * p[0] +
      t.cache_write_5m_tokens * p[1] +
      t.cache_write_1h_tokens * p[2] +
      t.cache_read_tokens * p[3] +
      t.output_tokens * p[4]) /
    1_000_000
  )
}

type Scope = {
  userId: string
  /** member: the member themselves, on a page, MCP or their own key. */
  surface: "member" | "voice" | "dm" | "channel" | "meeting"
  /** Whether the member's private memory may be read and written. */
  private: boolean
}

/** Members already on this memory: STANNY_MEMORY_MEMBERS, comma-separated
 * usernames or "*". Until the files on the Mac Studio have moved here, the
 * voice Stanny still remembers from them, so this store would answer
 * "nothing" and a delete here would not reach what it remembers. */
export function memoryOpenTo(username: string | null | undefined) {
  const list = (process.env.STANNY_MEMORY_MEMBERS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
  return list.includes("*") || (!!username && list.includes(username))
}

/** Who this memory belongs to and what the caller may see of it. The
 * budget and usage actions pass memory: false: they count money, not
 * memory, so they work before the move. */
async function scopeOf(
  actor: Actor,
  { memory = true }: { memory?: boolean } = {}
): Promise<Scope> {
  if (actor.service || actor.agent === "account")
    throw new Refusal("只有成員自己和 Stanny 能用小昱宏的記憶")
  if (memory) {
    const [member] = await db
      .select({ username: user.username })
      .from(user)
      .where(eq(user.id, actor.userId))
      .limit(1)
    if (!memoryOpenTo(member?.username))
      throw new Refusal("小昱宏的記憶還在搬家，搬完就能在這裡看與刪")
  }
  if (actor.agent !== "stanny")
    return { userId: actor.userId, surface: "member", private: true }
  const [row] = actor.tokenId
    ? await db
        .select({ surface: stannySessions.surface })
        .from(stannySessions)
        .where(
          and(
            eq(stannySessions.id, actor.tokenId),
            eq(stannySessions.userId, actor.userId)
          )
        )
        .limit(1)
    : []
  if (!row) throw new Refusal("找不到這個 Stanny 連線")
  const surface = row.surface as Scope["surface"]
  return {
    userId: actor.userId,
    surface,
    private: surface === "voice" || surface === "dm",
  }
}

/** Only Stanny writes what it summarised itself. */
async function stannyScope(actor: Actor) {
  if (actor.agent !== "stanny") throw new Refusal("只有 Stanny 能寫這個")
  const scope = await scopeOf(actor)
  if (!scope.private) throw new Refusal("在頻道裡不能寫私人記憶")
  return scope as Scope & { surface: "voice" | "dm" }
}

const taipeiDay = sql`(now() at time zone 'Asia/Taipei')::date`

async function spent(userId: string) {
  const [row] = await db
    .select({
      day: sql<string>`coalesce(sum(${stannyUsage.usd}) filter (where ${stannyUsage.userId} = ${userId} and (${stannyUsage.createdAt} at time zone 'Asia/Taipei')::date = ${taipeiDay}), 0)`,
      month: sql<string>`coalesce(sum(${stannyUsage.usd}), 0)`,
    })
    .from(stannyUsage)
    .where(
      sql`${stannyUsage.createdAt} >= (date_trunc('month', now() at time zone 'Asia/Taipei') at time zone 'Asia/Taipei')`
    )
  const day = Number(row?.day ?? 0)
  const month = Number(row?.month ?? 0)
  return {
    member_today_usd: Math.round(day * 10000) / 10000,
    member_day_cap_usd: DAY_CAP_USD,
    lab_month_usd: Math.round(month * 100) / 100,
    lab_month_cap_usd: MONTH_CAP_USD,
    /** Past either limit, Stanny answers with the lab's own model. */
    claude_allowed: day < DAY_CAP_USD && month < MONTH_CAP_USD,
  }
}

export const getStannyMemory = defineAction({
  name: "get_stanny_memory",
  title: "看小昱宏記得什麼",
  description:
    "What Stanny (小昱宏, the lab assistant) remembers about the signed-in member: facts they told it (with ids for forget_stanny_memory), one-line summaries of past conversations, older summaries by week and month, its reflection, and the facts members asked it to remember for everyone (public, with author). Stanny in a channel sees only the public part.",
  kind: "query",
  input: z.object({}),
  run: async (actor) => {
    const scope = await scopeOf(actor)
    const publicFacts = await publicFactsFor(scope.userId)
    if (!scope.private)
      return { scope: scope.surface, public: publicFacts, private: null }
    const [facts, episodes, digests, [profile]] = await Promise.all([
      db
        .select({
          id: stannyFacts.id,
          fact: stannyFacts.fact,
          importance: stannyFacts.importance,
          at: stannyFacts.createdAt,
        })
        .from(stannyFacts)
        .where(
          and(
            eq(stannyFacts.userId, scope.userId),
            eq(stannyFacts.public, false)
          )
        )
        .orderBy(desc(stannyFacts.importance), desc(stannyFacts.createdAt)),
      db
        .select({
          id: stannyEpisodes.id,
          day: stannyEpisodes.day,
          surface: stannyEpisodes.surface,
          summary: stannyEpisodes.summary,
        })
        .from(stannyEpisodes)
        .where(eq(stannyEpisodes.userId, scope.userId))
        .orderBy(desc(stannyEpisodes.day), desc(stannyEpisodes.createdAt))
        .limit(EPISODES_BACK),
      db
        .select({
          level: stannyDigests.level,
          key: stannyDigests.key,
          text: stannyDigests.text,
          rolled: stannyDigests.rolled,
        })
        .from(stannyDigests)
        .where(eq(stannyDigests.userId, scope.userId))
        .orderBy(asc(stannyDigests.level), asc(stannyDigests.key)),
      db
        .select({
          reflection: stannyProfiles.reflection,
          reflectedAt: stannyProfiles.reflectedAt,
          bond: stannyProfiles.bond,
        })
        .from(stannyProfiles)
        .where(eq(stannyProfiles.userId, scope.userId)),
    ])
    return {
      scope: scope.surface,
      public: publicFacts,
      private: {
        facts,
        episodes: episodes.reverse(),
        digests,
        reflection: profile?.reflection ?? null,
        reflected_at: profile?.reflectedAt ?? null,
        bond: profile?.bond ?? {},
      },
    }
  },
})

/** Public facts this member may hear: a test account's never reach a
 * person, and a person's never reach a test account (the /system rule of
 * listMembers). Nothing when Keycloak cannot say who is which. */
async function publicFactsFor(userId: string) {
  const system = await systemAccountIds().catch(() => null)
  if (!system) return []
  const keycloak = and(
    eq(account.userId, stannyFacts.userId),
    eq(account.providerId, "keycloak")
  )
  const [viewer] = await db
    .select({ sub: account.accountId })
    .from(account)
    .where(and(eq(account.userId, userId), eq(account.providerId, "keycloak")))
    .limit(1)
  const viewerIsSystem = !!viewer && system.has(viewer.sub)
  const rows = await db
    .select({
      id: stannyFacts.id,
      fact: stannyFacts.fact,
      author: user.name,
      sub: account.accountId,
      mine: sql<boolean>`${stannyFacts.userId} = ${userId}`,
      at: stannyFacts.createdAt,
    })
    .from(stannyFacts)
    .innerJoin(user, eq(user.id, stannyFacts.userId))
    .leftJoin(account, keycloak)
    .where(eq(stannyFacts.public, true))
    .orderBy(desc(stannyFacts.createdAt))
  return rows
    .filter((r) => (!!r.sub && system.has(r.sub)) === viewerIsSystem)
    .slice(0, PUBLIC_IN_PROMPT)
    .map((r) => ({
      id: r.id,
      fact: r.fact,
      author: r.author,
      mine: r.mine,
      at: r.at,
    }))
}

export const rememberStannyFact = defineAction({
  name: "remember_stanny_fact",
  title: "讓小昱宏記住一件事",
  description:
    "Has Stanny remember one thing about the signed-in member (importance 1 to 5). public: true makes it something every member's Stanny may bring up, shown with the member as author; use it only when the member asks for everyone to know, never for something about another person. Keeps the member's 100 most important private facts and their 5 newest public ones.",
  kind: "mutation",
  additive: true,
  input: z.object({
    fact: z.string().trim().min(1).max(300),
    importance: z.number().int().min(1).max(5).default(3),
    public: z.boolean().default(false),
  }),
  run: async (actor, input) => {
    const scope = await scopeOf(actor)
    if (!input.public && !scope.private)
      throw new Refusal("在頻道裡只能記公開的事")
    return db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext('stanny_facts'), hashtext(${scope.userId}))`
      )
      const [row] = await tx
        .insert(stannyFacts)
        .values({
          userId: scope.userId,
          fact: input.fact,
          importance: input.importance,
          public: input.public,
        })
        .returning({ id: stannyFacts.id })
      await tx.execute(sql`
        delete from ${stannyFacts} where id in (
          select id from ${stannyFacts}
          where user_id = ${scope.userId} and public = ${input.public}
          order by importance desc, created_at desc
          offset ${input.public ? PUBLIC_LIMIT : FACT_LIMIT})`)
      return { id: row.id, public: input.public }
    })
  },
})

export const forgetStannyMemory = defineAction({
  name: "forget_stanny_memory",
  title: "讓小昱宏忘掉",
  description:
    "Deletes what Stanny remembers about the signed-in member: one fact by fact_id, one conversation summary by episode_id, or everything (all: true; the closeness level stays). Forgetting a private fact also drops the reflection; forgetting a conversation drops the reflection and its week and month lines; Stanny rebuilds them later. Summaries of other conversations that mention a forgotten fact stay until those conversations are forgotten too. A public fact can be deleted by its author or a portal admin. The dm messages themselves stay in chat; delete those there.",
  kind: "mutation",
  confirm: true,
  idempotent: true,
  input: z
    .object({
      fact_id: z.uuid().optional(),
      episode_id: z.uuid().optional(),
      all: z.literal(true).optional(),
    })
    .refine(
      (v) =>
        [v.fact_id, v.episode_id, v.all].filter((x) => x !== undefined)
          .length === 1,
      { message: "請指定 fact_id、episode_id 或 all 其中一個" }
    ),
  run: async (actor, input) => {
    const scope = await scopeOf(actor)
    if (!scope.private) throw new Refusal("在頻道裡不能刪記憶")
    const forgetReflection = (
      tx: Parameters<Parameters<typeof db.transaction>[0]>[0]
    ) =>
      tx
        .update(stannyProfiles)
        .set({ reflection: null, reflectedAt: null, updatedAt: sql`now()` })
        .where(eq(stannyProfiles.userId, scope.userId))
    return db.transaction(async (tx) => {
      if (input.all) {
        await tx.delete(stannyFacts).where(eq(stannyFacts.userId, scope.userId))
        await tx
          .delete(stannyEpisodes)
          .where(eq(stannyEpisodes.userId, scope.userId))
        await tx
          .delete(stannyDigests)
          .where(eq(stannyDigests.userId, scope.userId))
        await forgetReflection(tx)
        return { forgotten: "all" }
      }
      if (input.fact_id) {
        const [fact] = await tx
          .select({ userId: stannyFacts.userId, public: stannyFacts.public })
          .from(stannyFacts)
          .where(eq(stannyFacts.id, input.fact_id))
        if (!fact) return { forgotten: null }
        const own = fact.userId === scope.userId
        if (
          !own &&
          !(
            fact.public &&
            scope.surface === "member" &&
            (await isAdmin(actor, "portal"))
          )
        )
          throw new Refusal("這不是你的記憶")
        await tx.delete(stannyFacts).where(eq(stannyFacts.id, input.fact_id))
        if (own && !fact.public) await forgetReflection(tx)
        return { forgotten: input.fact_id }
      }
      const [episode] = await tx
        .delete(stannyEpisodes)
        .where(
          and(
            eq(stannyEpisodes.id, input.episode_id!),
            eq(stannyEpisodes.userId, scope.userId)
          )
        )
        .returning({ day: stannyEpisodes.day })
      if (!episode) return { forgotten: null }
      // The week line is keyed by its Monday, and Stanny rolls a week into
      // the month of that Monday. The month's other weeks are unrolled so
      // they get rolled again into a new month line.
      const monday = sql`date_trunc('week', ${episode.day}::date)`
      const month = sql`to_char(${monday}, 'YYYY-MM')`
      await tx.delete(stannyDigests).where(
        and(
          eq(stannyDigests.userId, scope.userId),
          sql`(${stannyDigests.level} = 'week' and ${stannyDigests.key} = to_char(${monday}, 'YYYY-MM-DD'))
            or (${stannyDigests.level} = 'month' and ${stannyDigests.key} = ${month})`
        )
      )
      await tx
        .update(stannyDigests)
        .set({ rolled: false })
        .where(
          and(
            eq(stannyDigests.userId, scope.userId),
            eq(stannyDigests.level, "week"),
            sql`left(${stannyDigests.key}, 7) = ${month}`
          )
        )
      await forgetReflection(tx)
      return { forgotten: input.episode_id }
    })
  },
})

export const addStannyEpisode = defineAction({
  name: "add_stanny_episode",
  title: "記下這次聊天",
  description:
    "Stanny only: saves the one-line summary of a conversation that just ended, with the session's surface (voice or dm) and today's date in Taipei.",
  kind: "mutation",
  additive: true,
  quiet: true,
  input: z.object({ summary: z.string().trim().min(1).max(1000) }),
  run: async (actor, input) => {
    const scope = await stannyScope(actor)
    const [row] = await db
      .insert(stannyEpisodes)
      .values({
        userId: scope.userId,
        surface: scope.surface,
        summary: input.summary,
        day: taipeiDay,
      })
      .returning({ id: stannyEpisodes.id, day: stannyEpisodes.day })
    return row
  },
})

const digest = z.object({
  level: z.enum(["week", "month"]),
  key: z.string().regex(/^\d{4}-\d{2}(-\d{2})?$/),
  text: z.string().trim().min(1).max(1000),
  rolled: z.boolean().default(false),
})

export const saveStannyProfile = defineAction({
  name: "save_stanny_profile",
  title: "更新小昱宏的整理",
  description:
    "Stanny only: saves what it rewrote about the member: the reflection, week or month digests (upserted by level and key), and the bond state (closeness points, talk days, style; replaced whole). Each field is optional.",
  kind: "mutation",
  idempotent: true,
  quiet: true,
  input: z.object({
    reflection: z.string().trim().min(1).max(2000).optional(),
    digests: z.array(digest).max(24).optional(),
    bond: z.record(z.string(), z.unknown()).optional(),
  }),
  run: async (actor, input) => {
    const scope = await stannyScope(actor)
    for (const d of input.digests ?? [])
      if ((d.level === "week") !== (d.key.length === 10))
        throw new Refusal(`摘要的 key 格式不對：${d.key}`)
    if (input.bond && JSON.stringify(input.bond).length > 20_000)
      throw new Refusal("bond 太大")
    await db.transaction(async (tx) => {
      if (input.reflection !== undefined || input.bond !== undefined)
        await tx
          .insert(stannyProfiles)
          .values({
            userId: scope.userId,
            reflection: input.reflection ?? null,
            reflectedAt: input.reflection ? sql`now()` : null,
            bond: input.bond ?? {},
          })
          .onConflictDoUpdate({
            target: stannyProfiles.userId,
            set: {
              ...(input.reflection !== undefined && {
                reflection: input.reflection,
                reflectedAt: sql`now()`,
              }),
              ...(input.bond !== undefined && { bond: input.bond }),
              updatedAt: sql`now()`,
            },
          })
      for (const d of input.digests ?? [])
        await tx
          .insert(stannyDigests)
          .values({ userId: scope.userId, ...d })
          .onConflictDoUpdate({
            target: [
              stannyDigests.userId,
              stannyDigests.level,
              stannyDigests.key,
            ],
            set: { text: d.text, rolled: d.rolled },
          })
    })
    return { saved: true }
  },
})

const count = z.number().int().min(0).max(5_000_000)

export const recordStannyUsage = defineAction({
  name: "record_stanny_usage",
  title: "記下小昱宏的用量",
  description:
    "Stanny only: records the tokens of one model call for the member it is talking to. The portal prices it and returns the budget after it: claude_allowed false means the member's daily limit (US$0.5) or the lab's monthly limit (US$150) is reached, and Stanny should answer with the lab's own model.",
  kind: "mutation",
  additive: true,
  quiet: true,
  input: z.object({
    model: z.string().trim().min(1).max(80),
    input_tokens: count,
    cache_write_5m_tokens: count.default(0),
    cache_write_1h_tokens: count.default(0),
    cache_read_tokens: count.default(0),
    output_tokens: count,
  }),
  run: async (actor, input) => {
    if (actor.agent !== "stanny") throw new Refusal("只有 Stanny 能記用量")
    const scope = await scopeOf(actor, { memory: false })
    const usd = priceOf(input.model, input)
    await db.insert(stannyUsage).values({
      userId: scope.userId,
      surface: scope.surface,
      model: input.model,
      inputTokens: input.input_tokens,
      cacheReadTokens: input.cache_read_tokens,
      cacheWriteTokens:
        input.cache_write_5m_tokens + input.cache_write_1h_tokens,
      outputTokens: input.output_tokens,
      usd: usd.toFixed(6),
    })
    return { usd, ...(await spent(scope.userId)) }
  },
})

export const getStannyBudget = defineAction({
  name: "get_stanny_budget",
  title: "看小昱宏今天的額度",
  description:
    "How much of Stanny's Claude budget is used: the signed-in member's spend today (limit US$0.5, Taipei day) and the lab's spend this month (limit US$150). claude_allowed false means Stanny answers with the lab's own model until the limit resets.",
  kind: "query",
  input: z.object({}),
  run: async (actor) => spent((await scopeOf(actor, { memory: false })).userId),
})
