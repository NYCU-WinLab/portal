// Inbox mail (issue 460): a member hears of new items by mail, as they
// choose per kind in inbox_settings: mail_tasks (default immediate) and
// mail_messages (default daily); a task thread counts as a task, anything
// else as a message. Immediate mail is queued with the event, in the same
// transaction. The daily digest goes out after 08:00 Taipei time with the
// threads of the past day still unread, taken from inbox_events; the
// claim on last_digest_at makes it once a day, whichever process runs it.
import { eq, inArray, sql } from "drizzle-orm"
import { alias } from "drizzle-orm/pg-core"

import { queueMail } from "@/lib/actions/mail"
import { bodyOrFiles } from "@/lib/actions/chat-body"
import { db, type Db } from "@/lib/db"
import { user } from "@/lib/db/auth-schema"
import { chatMessages, chatTasks } from "@/lib/db/chat"
import { inboxSettings } from "@/lib/db/inbox"
import { mailBody } from "@/lib/mail-body"
import { emitErrorLog } from "@/lib/otel"

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0]

export const mailModes = ["immediate", "daily", "off"] as const
export type MailMode = (typeof mailModes)[number]

const DEFAULTS = { messages: "daily", tasks: "immediate" } as const

const base = () => process.env.BETTER_AUTH_URL ?? "https://portal.winlab.tw"

/** The members' mail settings, defaults filled in. */
async function modesOf(tx: Db | Tx, ids: string[]) {
  const rows = ids.length
    ? await tx
        .select({
          id: inboxSettings.userId,
          messages: inboxSettings.mailMessages,
          tasks: inboxSettings.mailTasks,
        })
        .from(inboxSettings)
        .where(inArray(inboxSettings.userId, ids))
    : []
  const map = new Map(rows.map((r) => [r.id, r]))
  return (id: string) => ({
    messages: (map.get(id)?.messages ?? DEFAULTS.messages) as MailMode,
    tasks: (map.get(id)?.tasks ?? DEFAULTS.tasks) as MailMode,
  })
}

const TITLE: Record<string, (name: string) => string> = {
  "inbox.post.created": (name) => `${name} 寄了訊息給你`,
  "inbox.task.assigned": (name) => `${name} 派了工作給你`,
  "inbox.task.updated": (name) => `${name} 更新了工作`,
}

/** Queues the mail for members who want this event at once. */
export async function queueImmediateMail(
  tx: Db | Tx,
  type: string,
  at: { threadId: string | null; postId: string | null },
  userIds: string[]
) {
  if (!at.threadId || !at.postId || !TITLE[type] || !userIds.length) return
  const root = alias(chatMessages, "mail_root")
  const [found] = await tx
    .select({
      isTask: sql<boolean>`${chatTasks.threadRootId} is not null`,
      subject: root.threadTitle,
      body: bodyOrFiles,
      origin: chatMessages.origin,
      client: chatMessages.client,
      author: user.name,
    })
    .from(chatMessages)
    .innerJoin(root, eq(root.id, at.threadId))
    .leftJoin(chatTasks, eq(chatTasks.threadRootId, root.id))
    .leftJoin(user, eq(user.id, chatMessages.authorUserId))
    .where(eq(chatMessages.id, at.postId))
  if (!found) return
  const item = {
    ...found,
    kind: found.isTask ? "task" : "message",
    subject: found.subject ?? "",
  }
  const mode = await modesOf(tx, userIds)
  const want = userIds.filter(
    (id) =>
      mode(id)[item.kind === "task" ? "tasks" : "messages"] === "immediate"
  )
  if (!want.length) return
  const people = await tx
    .select({ email: user.email })
    .from(user)
    .where(inArray(user.id, want))
  const author =
    (item.author ?? "已離開的成員") +
    (item.origin === "agent" ? `（${item.client ?? "agent"}）` : "")
  const { text, html } = mailBody({
    title: TITLE[type](author),
    rows: [["主旨", item.subject]],
    paragraphs: [[...item.body].slice(0, 1000).join("")],
    action: { label: "打開對話", url: `${base()}/inbox/${at.threadId}` },
    links: [{ label: "寄信設定", url: `${base()}/inbox/settings` }],
  })
  for (const { email } of people)
    if (email)
      await queueMail(tx, {
        kind: "inbox_item",
        to: [email],
        subject: `[收件匣] ${item.subject}`,
        text,
        html,
      })
}

type DigestRow = {
  thread_id: string
  subject: string
  kind: string
  posts: number
  last_author: string | null
}

/** The digest of one member, claimed for today: null when another run
 * already took it or it is not yet time. */
async function digestOne(userId: string) {
  return db.transaction(async (tx) => {
    const cutoff = sql`((date_trunc('day', now() at time zone 'Asia/Taipei') + interval '8 hours') at time zone 'Asia/Taipei')`
    const claimed = await tx.execute<{ since: Date | null }>(sql`
      with prior as (
        select last_digest_at from ${inboxSettings} where user_id = ${userId})
      insert into ${inboxSettings} (user_id, last_digest_at)
      values (${userId}, now())
      on conflict (user_id) do update set last_digest_at = now()
        where ${inboxSettings.lastDigestAt} is null
           or ${inboxSettings.lastDigestAt} < ${cutoff}
      returning (select last_digest_at from prior) as since`)
    if (!claimed.rows.length) return null
    const since = claimed.rows[0].since
    const mode = (await modesOf(tx, [userId]))(userId)
    const daily = (kind: string) =>
      mode[kind === "task" ? "tasks" : "messages"] === "daily"
    // Threads with events since the last digest that the member has not
    // read on the web since.
    const { rows } = await tx.execute<DigestRow>(sql`
      select t.id as thread_id, t.thread_title as subject,
        case when k.thread_root_id is null then 'message' else 'task' end as kind,
        count(*)::int as posts,
        (select coalesce(a.name, u.name) from chat_messages p
          left join users u on u.id = p.author_user_id
          left join agents a on a.id = p.author_agent_id
          where p.id = t.id or p.thread_root_id = t.id
          order by p.seq desc limit 1) as last_author
      from inbox_events e
      join chat_messages t on t.id = e.thread_id
      join chat_messages p on p.id = e.post_id
      left join chat_tasks k on k.thread_root_id = t.id
      join chat_thread_follows r on r.thread_root_id = t.id and r.user_id = e.user_id
      where e.user_id = ${userId}
        and e.type like 'inbox.%'
        and e.type <> 'inbox.test'
        and e.created_at > ${since ?? sql`now() - interval '1 day'`}
        and r.last_read_seq < p.seq
      group by t.id, t.thread_title, k.thread_root_id
      order by max(e.created_at) desc
      limit 30`)
    const items = rows.filter((r) => daily(r.kind))
    if (!items.length) return 0
    const [{ email }] = await tx
      .select({ email: user.email })
      .from(user)
      .where(eq(user.id, userId))
    if (!email) return 0
    const { text, html } = mailBody({
      title: `收件匣有 ${items.length} 則沒讀`,
      rows: items.map((i) => [
        i.subject,
        `${i.posts} 則，最新是 ${i.last_author ?? "已離開的成員"}`,
      ]),
      action: { label: "打開收件匣", url: `${base()}/inbox` },
      links: [{ label: "寄信設定", url: `${base()}/inbox/settings` }],
    })
    await queueMail(tx, {
      kind: "inbox_digest",
      to: [email],
      subject: `[收件匣] ${items.length} 則沒讀`,
      text,
      html,
    })
    return items.length
  })
}

/** Sends today's digests that are due; returns how many mails it queued. */
export async function sendInboxDigests(only?: string[]) {
  const { rows } = await db.execute<{ user_id: string }>(sql`
    select distinct e.user_id
    from inbox_events e
    left join inbox_settings s on s.user_id = e.user_id
    left join chat_tasks k on k.thread_root_id = e.thread_id
    where e.type like 'inbox.%'
      and e.type <> 'inbox.test'
      and e.thread_id is not null
      and e.created_at > coalesce(s.last_digest_at, now() - interval '1 day')
      and now() >= ((date_trunc('day', now() at time zone 'Asia/Taipei') + interval '8 hours') at time zone 'Asia/Taipei')
      and (case when k.thread_root_id is not null
            then coalesce(s.mail_tasks, ${DEFAULTS.tasks})
            else coalesce(s.mail_messages, ${DEFAULTS.messages}) end) = 'daily'
      ${only ? sql`and e.user_id in ${only}` : sql``}`)
  let queued = 0
  for (const { user_id } of rows)
    queued += (await digestOne(user_id).catch((error) => {
      emitErrorLog(error, { "inbox.digest": "member" })
      return 0
    }))
      ? 1
      : 0
  return queued
}

/** Checks every 10 minutes whether digests are due. */
export function startInboxDigest() {
  const tick = () =>
    void sendInboxDigests().catch((error) =>
      emitErrorLog(error, { "inbox.digest": "run" })
    )
  setInterval(tick, 10 * 60_000).unref()
  tick()
}
