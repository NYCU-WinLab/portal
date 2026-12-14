// Inbox safety (issue 459): one member's agent cannot flood, repeat or
// speak for its member without leave.
// - Limits: an agent may write 30 posts and reach 10 new people an hour.
// - client_ref: the same ref from the same author returns the first post.
// - Blocks: a member who blocked someone gets no new thread or task from
//   them, and their replies in shared threads stay quiet.
// - Hold: with hold_agent_sends on, what an agent sends is kept in
//   inbox_held_sends and runs, as that agent, only when the member lets it
//   go on the web. A held send is never a post, so nobody sees it.
import {
  and,
  count,
  countDistinct,
  eq,
  gt,
  inArray,
  isNull,
  sql,
} from "drizzle-orm"
import { z } from "zod"

import {
  type Actor,
  defineAction,
  Refusal,
  runAction,
} from "@/lib/actions/define"
import { type MailMode, mailModes } from "@/lib/actions/inbox-mail"
import { resolveRecipients } from "@/lib/actions/member-aliases"
import { db, type Db } from "@/lib/db"
import { user } from "@/lib/db/auth-schema"
import { chatMessages, chatThreadFollows } from "@/lib/db/chat"
import { inboxBlocks, inboxHeldSends, inboxSettings } from "@/lib/db/inbox"

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0]

export const HOURLY_POSTS = 30
export const HOURLY_PEOPLE = 10

export const clientRef = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[\x21-\x7e]+$/, "client_ref 只能用英數與符號")
  .optional()
  .describe(
    "Your own id for this send (an idempotency key): sending the same client_ref again returns the first result instead of a second post."
  )

/** Whether an agent, not the member on the web, is acting. */
export const isAgent = (actor: Actor) =>
  actor.via !== "web" || actor.agent === "stanny"

// Actors that run a send the member let go: never held again.
const released = new WeakSet<Actor>()

/** Whether this send waits for the member. */
export async function holdsSends(actor: Actor) {
  if (!isAgent(actor) || released.has(actor)) return false
  const [row] = await db
    .select({ hold: inboxSettings.holdAgentSends })
    .from(inboxSettings)
    .where(eq(inboxSettings.userId, actor.userId))
  return row?.hold ?? false
}

export type HeldAction =
  | "send_message"
  | "reply_inbox"
  | "create_task"
  | "update_task"
  | "send_chat_message"

/** The post a client_ref already made as the member, if any, with its
 * thread (the root's id). */
export async function postByRef(tx: Db | Tx, authorId: string, ref?: string) {
  if (!ref) return null
  const [row] = await tx
    .select({
      id: chatMessages.id,
      threadId: sql<string>`coalesce(${chatMessages.threadRootId}, ${chatMessages.id})`,
    })
    .from(chatMessages)
    .where(
      and(
        eq(chatMessages.authorUserId, authorId),
        isNull(chatMessages.authorAgentId),
        eq(chatMessages.clientRef, ref)
      )
    )
  return row ?? null
}

/** Keeps the send for the member to let go; the same client_ref keeps it
 * once. */
export async function hold(
  actor: Actor,
  action: HeldAction,
  input: Record<string, unknown>
) {
  const ref = (input.client_ref as string | undefined) ?? null
  const [row] = await db
    .insert(inboxHeldSends)
    .values({
      authorId: actor.userId,
      agentId: actor.agent === "account" ? actor.agentId : null,
      action,
      input,
      client: actor.agent === "stanny" ? "Stanny" : (actor.client ?? null),
      clientRef: ref,
    })
    .onConflictDoNothing()
    .returning({ id: inboxHeldSends.id })
  if (row) return { held: true, pending_id: row.id, duplicate: false }
  const [first] = await db
    .select({ id: inboxHeldSends.id })
    .from(inboxHeldSends)
    .where(
      and(
        eq(inboxHeldSends.authorId, actor.userId),
        eq(inboxHeldSends.clientRef, ref ?? "")
      )
    )
  return { held: true, pending_id: first?.id ?? null, duplicate: true }
}

/** Run first in a send's transaction: serialises the author's sends, so
 * two at once cannot both pass the limits, then checks them for an agent.
 * newPeople are the members this send adds to a thread. */
export async function guardSend(
  tx: Tx,
  actor: Actor,
  { posts = 1, newPeople = [] as string[] } = {}
) {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtext('inbox_send'), hashtext(${actor.userId}))`
  )
  if (!isAgent(actor)) return
  const hour = sql`now() - interval '1 hour'`
  const [{ n }] = await tx
    .select({ n: count() })
    .from(chatMessages)
    .where(
      and(
        eq(chatMessages.authorUserId, actor.userId),
        isNull(chatMessages.authorAgentId),
        gt(chatMessages.createdAt, hour)
      )
    )
  if (n + posts > HOURLY_POSTS)
    throw new Refusal(
      `agent 1 小時最多寫 ${HOURLY_POSTS} 則，這小時已寫 ${n} 則，請晚點再試`
    )
  if (!newPeople.length) return
  const recent = await tx
    .selectDistinct({ id: chatThreadFollows.userId })
    .from(chatThreadFollows)
    .innerJoin(
      chatMessages,
      eq(chatMessages.id, chatThreadFollows.threadRootId)
    )
    .where(
      and(
        eq(chatMessages.authorUserId, actor.userId),
        isNull(chatMessages.authorAgentId),
        isNull(chatMessages.threadRootId),
        gt(chatMessages.createdAt, hour),
        inArray(chatThreadFollows.role, ["to", "assignee"])
      )
    )
  const people = new Set([...recent.map((r) => r.id), ...newPeople])
  if (people.size > HOURLY_PEOPLE)
    throw new Refusal(
      `agent 1 小時最多寄給 ${HOURLY_PEOPLE} 位成員(群組裡每人各算 1 位)，這次會到 ${people.size} 位，請晚點再試`
    )
}

/** The members among ids who blocked author. */
export async function blockersOf(tx: Db | Tx, authorId: string, ids: string[]) {
  if (!ids.length) return new Set<string>()
  const rows = await tx
    .select({ id: inboxBlocks.userId })
    .from(inboxBlocks)
    .where(
      and(eq(inboxBlocks.blockedId, authorId), inArray(inboxBlocks.userId, ids))
    )
  return new Set(rows.map((r) => r.id))
}

/** Refuses a new thread, task or assignee that reaches a member who
 * blocked the sender. */
export async function refuseBlocked(authorId: string, ids: string[]) {
  const blockers = await blockersOf(db, authorId, ids)
  if (!blockers.size) return
  const names = await db
    .select({ name: user.name })
    .from(user)
    .where(inArray(user.id, [...blockers]))
  throw new Refusal(`${names.map((n) => n.name).join("、")} 不收你的訊息`)
}

/** Unread and events skip posts by someone the reader blocked. */
export const notBlocked = (reader: unknown, author: unknown) => sql`not exists (
  select 1 from ${inboxBlocks} b
  where b.user_id = ${reader} and b.blocked_id = ${author})`

// ---- Settings ----

const memberName = z.string().trim().min(1).max(100)

export const getInboxSettings = defineAction({
  name: "get_inbox_settings",
  title: "看收件匣設定",
  description:
    "The member's inbox settings: hold_agent_sends (when on, what an agent sends for them waits until they let it go on /inbox), the members they blocked, and the sends waiting for them (held: action, input, the client that sent it).",
  kind: "query",
  input: z.object({}),
  run: async (actor) => {
    const [settings, blocked, held] = await Promise.all([
      db
        .select({
          hold: inboxSettings.holdAgentSends,
          messages: inboxSettings.mailMessages,
          tasks: inboxSettings.mailTasks,
        })
        .from(inboxSettings)
        .where(eq(inboxSettings.userId, actor.userId)),
      db
        .select({ id: inboxBlocks.blockedId, name: user.name })
        .from(inboxBlocks)
        .innerJoin(user, eq(user.id, inboxBlocks.blockedId))
        .where(eq(inboxBlocks.userId, actor.userId)),
      db
        .select()
        .from(inboxHeldSends)
        .where(eq(inboxHeldSends.authorId, actor.userId))
        .orderBy(inboxHeldSends.createdAt),
    ])
    return {
      hold_agent_sends: settings[0]?.hold ?? false,
      mail_messages: (settings[0]?.messages ?? "daily") as MailMode,
      mail_tasks: (settings[0]?.tasks ?? "immediate") as MailMode,
      blocked,
      held: held.map((h) => ({
        id: h.id,
        action: h.action as HeldAction,
        input: h.input as Record<string, unknown>,
        client: h.client,
        created_at: h.createdAt.toISOString(),
      })),
    }
  },
})

export const setInboxSettings = defineAction({
  name: "set_inbox_settings",
  title: "改收件匣設定",
  description:
    "Changes the member's inbox settings; each field is optional. hold_agent_sends: an agent may turn it on, only the member on the web may turn it off. mail_messages and mail_tasks: how the member hears of new messages and tasks by mail (immediate, daily for one digest after 08:00 Taipei time, off; defaults daily and immediate).",
  kind: "mutation",
  idempotent: true,
  input: z.object({
    hold_agent_sends: z.boolean().optional(),
    mail_messages: z.enum(mailModes).optional(),
    mail_tasks: z.enum(mailModes).optional(),
  }),
  run: async (actor, input) => {
    if (input.hold_agent_sends === false && isAgent(actor))
      throw new Refusal("只有成員本人在網頁上能關掉這個設定")
    const set = {
      ...(input.hold_agent_sends !== undefined && {
        holdAgentSends: input.hold_agent_sends,
      }),
      ...(input.mail_messages && { mailMessages: input.mail_messages }),
      ...(input.mail_tasks && { mailTasks: input.mail_tasks }),
    }
    if (!Object.keys(set).length) throw new Refusal("沒有要改的設定")
    const [row] = await db
      .insert(inboxSettings)
      .values({ userId: actor.userId, ...set })
      .onConflictDoUpdate({ target: inboxSettings.userId, set })
      .returning()
    return {
      hold_agent_sends: row.holdAgentSends,
      mail_messages: row.mailMessages as MailMode,
      mail_tasks: row.mailTasks as MailMode,
    }
  },
})

async function oneMember(actor: Actor, name: string) {
  const [member] = await resolveRecipients(actor, [name])
  if (member.id === actor.userId) throw new Refusal("不能封鎖自己")
  return member
}

export const blockInboxSender = defineAction({
  name: "block_inbox_sender",
  title: "封鎖寄件人",
  description:
    "Stops a member (named as for send_message) from starting threads or tasks with the signed-in member; their replies in shared threads no longer count as unread or raise events.",
  kind: "mutation",
  additive: true,
  idempotent: true,
  input: z.object({ member: memberName }),
  run: async (actor, input) => {
    const member = await oneMember(actor, input.member)
    await db
      .insert(inboxBlocks)
      .values({ userId: actor.userId, blockedId: member.id })
      .onConflictDoNothing()
    return { blocked: { id: member.id, name: member.name } }
  },
})

export const unblockInboxSender = defineAction({
  name: "unblock_inbox_sender",
  title: "解除封鎖",
  description: "Lets a blocked member write to the signed-in member again.",
  kind: "mutation",
  idempotent: true,
  input: z.object({ member: memberName }),
  run: async (actor, input) => {
    const member = await oneMember(actor, input.member)
    await db
      .delete(inboxBlocks)
      .where(
        and(
          eq(inboxBlocks.userId, actor.userId),
          eq(inboxBlocks.blockedId, member.id)
        )
      )
    return { unblocked: { id: member.id, name: member.name } }
  },
})

// The actions a held send runs, set by inbox.ts (which imports this file).
const runners = new Map<HeldAction, Parameters<typeof runAction>[0]>()
export function registerHeldRunner(
  name: HeldAction,
  action: Parameters<typeof runAction>[0]
) {
  runners.set(name, action)
}

export const releaseInboxSend = defineAction({
  name: "release_inbox_send",
  title: "放行 agent 的訊息",
  description:
    "Lets a held send go (approve true: it runs now, as the agent that made it) or drops it (approve false).",
  kind: "mutation",
  mcpExcludedBecause:
    "letting an agent's held send go is the member's own decision; an agent must never approve what it sent",
  input: z.object({ pending_id: z.uuid(), approve: z.boolean() }),
  run: async (actor, input) => {
    if (isAgent(actor)) throw new Refusal("只有成員本人在網頁上能放行")
    // Taken out first, so two clicks cannot run it twice; put back if the
    // send is refused now (a block, the limits).
    const [row] = await db
      .delete(inboxHeldSends)
      .where(
        and(
          eq(inboxHeldSends.id, input.pending_id),
          eq(inboxHeldSends.authorId, actor.userId)
        )
      )
      .returning()
    if (!row) throw new Refusal("找不到這則待放行的訊息")
    if (!input.approve) return { released: false, result: null }
    const agent: Actor = {
      userId: actor.userId,
      via: "mcp",
      client: row.client ?? undefined,
      ...(row.client === "Stanny" && { agent: "stanny" as const }),
      // An agent account's send runs as that agent, never as the member.
      ...(row.agentId && {
        agent: "account" as const,
        agentId: row.agentId,
      }),
    }
    released.add(agent)
    const runner = runners.get(row.action as HeldAction)
    if (!runner) throw new Error(`no runner for ${row.action}`)
    try {
      const result = await runAction(runner, agent, row.input)
      return { released: true, result: result as Record<string, unknown> }
    } catch (error) {
      await db.insert(inboxHeldSends).values(row).onConflictDoNothing()
      throw error
    }
  },
})

/** How many sends wait for the member. */
export async function heldCount(userId: string) {
  const [{ n }] = await db
    .select({ n: countDistinct(inboxHeldSends.id) })
    .from(inboxHeldSends)
    .where(eq(inboxHeldSends.authorId, userId))
  return n
}
