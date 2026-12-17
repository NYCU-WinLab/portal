// Inbox safety (issue 459): one member's agent cannot flood, repeat or
// speak for its member without leave.
// - Limits: an agent may write 30 posts and reach 10 new people an hour;
//   anyone, on the web too, may give 30 tasks an hour (issue 564).
// - client_ref: the same ref from the same author returns the first post.
// - Blocks: a member who blocked someone gets no new thread or task from
//   them, and their replies in shared threads stay quiet.
// Holding agent sends for the member's leave was retired (ui issue 121): a
// member's agent is theirs to trust, and the limits above still apply.
import { and, count, eq, gt, inArray, isNull, sql } from "drizzle-orm"
import { z } from "zod"

import {
  type Actor,
  defineAction,
  inPerson,
  Refusal,
} from "@/lib/actions/define"
import { type MailMode, mailModes } from "@/lib/actions/inbox-mail"
import { resolveRecipients } from "@/lib/actions/member-aliases"
import { db, type Db } from "@/lib/db"
import { user } from "@/lib/db/auth-schema"
import { chatMessages, chatTasks, chatThreadFollows } from "@/lib/db/chat"
import { inboxBlocks, inboxSettings } from "@/lib/db/inbox"

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0]

export const HOURLY_POSTS = 30
export const HOURLY_PEOPLE = 10
export const HOURLY_TASKS = 30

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
  !inPerson(actor) || actor.agent === "stanny"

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

/** Run first in a send's transaction: serialises the author's sends, so
 * two at once cannot both pass the limits, then checks them for an agent.
 * newPeople are the members this send adds to a thread; task is set when it
 * gives a new task, which is limited for everyone. */
export async function guardSend(
  tx: Tx,
  actor: Actor,
  { posts = 1, newPeople = [] as string[], task = false } = {}
) {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtext('inbox_send'), hashtext(${actor.userId}))`
  )
  const hour = sql`now() - interval '1 hour'`
  if (task) {
    const [{ given }] = await tx
      .select({ given: count() })
      .from(chatTasks)
      .innerJoin(chatMessages, eq(chatMessages.id, chatTasks.threadRootId))
      .where(
        and(
          eq(chatMessages.authorUserId, actor.userId),
          gt(chatMessages.createdAt, hour)
        )
      )
    if (given >= HOURLY_TASKS)
      throw new Refusal(`1 小時最多派 ${HOURLY_TASKS} 個工作，請晚點再試`)
  }
  if (!isAgent(actor)) return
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
    "The member's inbox settings: mail_messages and mail_tasks (how they hear of new messages and tasks by mail), push_preview (whether a push to their devices shows the text on the lock screen; off shows only who wrote) and the members they blocked.",
  kind: "query",
  input: z.object({}),
  run: async (actor) => {
    const [settings, blocked] = await Promise.all([
      db
        .select({
          messages: inboxSettings.mailMessages,
          tasks: inboxSettings.mailTasks,
          preview: inboxSettings.pushPreview,
        })
        .from(inboxSettings)
        .where(eq(inboxSettings.userId, actor.userId)),
      db
        .select({ id: inboxBlocks.blockedId, name: user.name })
        .from(inboxBlocks)
        .innerJoin(user, eq(user.id, inboxBlocks.blockedId))
        .where(eq(inboxBlocks.userId, actor.userId)),
    ])
    return {
      mail_messages: (settings[0]?.messages ?? "daily") as MailMode,
      mail_tasks: (settings[0]?.tasks ?? "immediate") as MailMode,
      push_preview: settings[0]?.preview ?? false,
      blocked,
    }
  },
})

export const setInboxSettings = defineAction({
  name: "set_inbox_settings",
  title: "改收件匣設定",
  description:
    "Changes the member's inbox settings; each field is optional. mail_messages and mail_tasks: how the member hears of new messages and tasks by mail (immediate, daily for one digest after 08:00 Taipei time, off; defaults daily and immediate). push_preview: whether a push shows the message text on the lock screen (default off: only who wrote).",
  kind: "mutation",
  idempotent: true,
  input: z.object({
    mail_messages: z.enum(mailModes).optional(),
    mail_tasks: z.enum(mailModes).optional(),
    push_preview: z.boolean().optional(),
  }),
  run: async (actor, input) => {
    const set = {
      ...(input.mail_messages && { mailMessages: input.mail_messages }),
      ...(input.mail_tasks && { mailTasks: input.mail_tasks }),
      ...(input.push_preview !== undefined && {
        pushPreview: input.push_preview,
      }),
    }
    if (!Object.keys(set).length) throw new Refusal("沒有要改的設定")
    const [row] = await db
      .insert(inboxSettings)
      .values({ userId: actor.userId, ...set })
      .onConflictDoUpdate({ target: inboxSettings.userId, set })
      .returning()
    return {
      mail_messages: row.mailMessages as MailMode,
      mail_tasks: row.mailTasks as MailMode,
      push_preview: row.pushPreview,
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
