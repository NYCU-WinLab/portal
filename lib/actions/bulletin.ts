import { Refusal } from "./define"
import { and, desc, eq, inArray, isNull, or, sql } from "drizzle-orm"

import { queueAnnouncementNotices } from "@/lib/actions/agent-notices"
import { clearReactions } from "@/lib/actions/message-reactions"
import { queueChatEvents } from "@/lib/actions/inbox-events"
import { WINLAB_KEY } from "@/lib/actions/project-channels"
import { z } from "zod"

import { isAdmin } from "@/lib/actions/authz"
import { type Actor, defineAction } from "@/lib/actions/define"
import { queueMail } from "@/lib/actions/mail"
import { queuePush } from "@/lib/actions/push"
import { mailStatus } from "@/lib/mail-outbox"
import { mailBody } from "@/lib/mail-body"
import { db } from "@/lib/db"
import {
  admins,
  announcementReads,
  announcements,
  chatChannels,
  chatMembers,
  chatMessages,
  mailOutbox,
  memberAvatars,
  user,
} from "@/lib/db/schema"
import { labDirectory } from "@/lib/keycloak"

const id = z.uuid("id 格式不對")
const title = z.string().trim().min(1, "請填標題").max(100, "標題最多 100 字")
const content = z
  .string()
  .trim()
  .min(1, "請填內容")
  .max(5000, "內容最多 5000 字")

/** Everyone in the lab who has not left, by the Keycloak groups. */
async function labEmails() {
  const directory = await labDirectory()
  return [...directory.values()].flatMap((member) =>
    member.email && member.status !== "alumni" ? [member.email] : []
  )
}

function announcementMail(post: { title: string; content: string }) {
  const link = `${process.env.BETTER_AUTH_URL}/bulletin`
  return {
    subject: `[WinLab 公告] ${post.title}`,
    ...mailBody({
      title: post.title,
      paragraphs: post.content.split(/\n{2,}/),
      action: { label: "查看公告", url: link },
    }),
  }
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

/** The WinLab channel (issue 517), where every announcement is a message.
 * The sync makes it within minutes of a deploy; until then nothing posts. */
async function winlab(tx: Tx) {
  const [channel] = await tx
    .select({ id: chatChannels.id })
    .from(chatChannels)
    .where(eq(chatChannels.keycloakGroupId, WINLAB_KEY))
  if (!channel) throw new Refusal("WinLab 頻道還沒建好，請過幾分鐘再發")
  return channel
}

export const listAnnouncements = defineAction({
  name: "list_announcements",
  title: "公告",
  description:
    "Lab announcements, newest first, each with id, title, full content, author name, created_at, updated_at and mail: null when it was posted without mail, otherwise the mail's status (queued, sent or failed) and how many members it went to. Every member sees the same list.",
  kind: "query",
  input: z.object({ limit: z.number().int().min(1).max(100).default(50) }),
  run: async (_actor, { limit }) => {
    const rows = await db
      .select({
        id: announcements.id,
        title: announcements.title,
        content: announcements.content,
        author: user.name,
        createdAt: announcements.createdAt,
        updatedAt: announcements.updatedAt,
        mailId: announcements.mailId,
        sentAt: mailOutbox.sentAt,
        attempts: mailOutbox.attempts,
        nextAttemptAt: mailOutbox.nextAttemptAt,
        recipients: sql<number>`cardinality(${mailOutbox.bcc})`,
      })
      .from(announcements)
      .leftJoin(user, eq(user.id, announcements.authorId))
      .leftJoin(mailOutbox, eq(mailOutbox.id, announcements.mailId))
      .orderBy(desc(announcements.createdAt))
      .limit(limit)
    return {
      announcements: rows.map(
        ({ mailId, sentAt, attempts, nextAttemptAt, recipients, ...post }) => ({
          ...post,
          mail: mailId
            ? {
                status: mailStatus({ sentAt, attempts, nextAttemptAt }),
                recipients,
              }
            : null,
        })
      ),
    }
  },
})

export const createAnnouncement = defineAction({
  name: "create_announcement",
  admin: "portal",
  title: "發公告",
  description:
    "Posts an announcement as a message in the WinLab chat channel (every current lab member is in it), for portal admins only. Each member's agents hear of it as owner.announcement. notify=true also mails it to every current lab member (the Keycloak /lab-member groups, alumni left out), once; notify=false posts quietly. Mail cannot be recalled, so confirm the wording and whether to notify with the member first.",
  kind: "mutation",
  confirm: true,
  input: z.object({ title, content, notify: z.boolean().default(false) }),
  run: async (actor, post) => {
    const bcc = post.notify ? await labEmails() : []
    if (post.notify && bcc.length === 0)
      throw new Refusal("找不到實驗室成員的信箱，沒有發出")
    return db.transaction(async (tx) => {
      const channel = await winlab(tx)
      const mailId = post.notify
        ? await queueMail(tx, {
            kind: "announcement",
            to: [],
            bcc,
            ...announcementMail(post),
          })
        : null
      const [{ seq }] = await tx
        .update(chatChannels)
        .set({ lastSeq: sql`${chatChannels.lastSeq} + 1` })
        .where(eq(chatChannels.id, channel.id))
        .returning({ seq: chatChannels.lastSeq })
      const [message] = await tx
        .insert(chatMessages)
        .values({
          channelId: channel.id,
          seq,
          threadTitle: post.title,
          authorUserId: actor.userId,
          origin: actor.agent ? "agent" : "human",
          body: post.content,
        })
        .returning({ id: chatMessages.id })
      const [created] = await tx
        .insert(announcements)
        .values({
          title: post.title,
          content: post.content,
          authorId: actor.userId,
          mailId,
          messageId: message.id,
        })
        .returning({ id: announcements.id, title: announcements.title })
      // The poster has read their own post; everyone else in the channel
      // hears of it, and so do their agents.
      await tx
        .update(chatMembers)
        .set({ lastReadSeq: sql`greatest(${chatMembers.lastReadSeq}, ${seq})` })
        .where(
          and(
            eq(chatMembers.channelId, channel.id),
            eq(chatMembers.userId, actor.userId)
          )
        )
      await tx
        .insert(announcementReads)
        .values({ userId: actor.userId, announcementId: created.id })
      const people = await tx
        .select({ userId: chatMembers.userId, agentId: chatMembers.agentId })
        .from(chatMembers)
        .where(eq(chatMembers.channelId, channel.id))
      const users = people.flatMap((p) =>
        p.userId && p.userId !== actor.userId ? [p.userId] : []
      )
      await queueChatEvents(
        tx,
        "chat.message.created",
        { channelId: channel.id, messageId: message.id },
        { users, agents: people.flatMap((p) => (p.agentId ? [p.agentId] : [])) }
      )
      await queueAnnouncementNotices(
        tx,
        { channelId: channel.id, messageId: message.id },
        actor.userId,
        users
      )
      // A quiet post (notify=false) stays off their devices too.
      if (post.notify) await queuePush(tx, "announcement", created.id, users)
      return { ...created, mailedTo: bcc.length }
    })
  },
})

export const updateAnnouncement = defineAction({
  name: "update_announcement",
  admin: "portal",
  title: "編輯公告",
  description:
    "Changes an announcement's title and content, for portal admins only, and its message in the WinLab channel with it. Never mails again, even when the post was mailed.",
  kind: "mutation",
  input: z.object({ id, title, content }),
  run: async (actor, { id, title, content }) => {
    return db.transaction(async (tx) => {
      const [updated] = await tx
        .update(announcements)
        .set({ title, content, updatedAt: sql`now()` })
        .where(eq(announcements.id, id))
        .returning({ id: announcements.id, messageId: announcements.messageId })
      if (!updated) throw new Refusal("找不到這則公告")
      if (updated.messageId)
        await tx
          .update(chatMessages)
          .set({ threadTitle: title, body: content, editedAt: sql`now()` })
          .where(eq(chatMessages.id, updated.messageId))
      return { id: updated.id }
    })
  },
})

export const deleteAnnouncement = defineAction({
  name: "delete_announcement",
  admin: "portal",
  title: "刪除公告",
  description:
    "Deletes an announcement, for portal admins only: its message in the WinLab channel shows as deleted. Mail already sent stays in members' inboxes; mail still queued is not sent.",
  kind: "mutation",
  confirm: true,
  idempotent: true,
  input: z.object({ id }),
  run: async (actor, { id }) => {
    return db.transaction(async (tx) => {
      const [removed] = await tx
        .delete(announcements)
        .where(eq(announcements.id, id))
        .returning({
          id: announcements.id,
          mailId: announcements.mailId,
          messageId: announcements.messageId,
        })
      if (!removed) throw new Refusal("找不到這則公告")
      // The message goes as any deleted message does: its place stays, its
      // text does not.
      if (removed.messageId) {
        await tx
          .update(chatMessages)
          .set({ body: "", threadTitle: null, deletedAt: sql`now()` })
          .where(eq(chatMessages.id, removed.messageId))
        await clearReactions(tx, removed.messageId)
      }
      if (removed.mailId)
        await tx
          .delete(mailOutbox)
          .where(
            sql`${mailOutbox.id} = ${removed.mailId} and ${mailOutbox.sentAt} is null`
          )
      return { id: removed.id }
    })
  },
})

/** The inbox and the badges count an announcement as unread for this long, at
 * most. In the channel it is unread until it is read, whatever its age. */
const UNREAD_DAYS = 30

/** Whether an announcement is new enough to call attention to (the badges,
 * the bar on top of the channel). */
export const isRecentAnnouncement = (at: string) =>
  new Date(at).getTime() > Date.now() - UNREAD_DAYS * 864e5

/** A member's unread announcements of the last 30 days, newest first. */
export async function unreadAnnouncements(userId: string, since?: Date) {
  const rows = await db
    .select({
      id: announcements.id,
      title: announcements.title,
      content: announcements.content,
      author: user.name,
      at: announcements.createdAt,
    })
    .from(announcements)
    .leftJoin(user, eq(user.id, announcements.authorId))
    .leftJoin(
      announcementReads,
      and(
        eq(announcementReads.announcementId, announcements.id),
        eq(announcementReads.userId, userId)
      )
    )
    .where(
      and(
        isNull(announcementReads.userId),
        sql`${announcements.createdAt} > now() - make_interval(days => ${UNREAD_DAYS})`,
        since ? sql`${announcements.createdAt} > ${since}` : undefined
      )
    )
    .orderBy(desc(announcements.createdAt))
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    author: r.author,
    at: r.at.toISOString(),
    snippet: [...r.content].slice(0, 200).join(""),
  }))
}

export const getAnnouncement = defineAction({
  name: "get_announcement",
  title: "看公告",
  description:
    "One lab announcement by id (from list_announcements or list_my_inbox): title, full content, author, created_at, whether the member has read it on the web, and message_id and channel_id (its message in the WinLab channel, null before it moved there). For its author and portal admins, readers says how many people in the WinLab channel read it, lists those who have not (unread) and those who have with when (read_by, latest first); avatar is the version of a picture, shown from /avatars/<id>?v=<avatar>; for anyone else readers is null. Reading it here does not mark it read.",
  kind: "query",
  input: z.object({ id }),
  run: async (actor, input) => {
    const [row] = await db
      .select({
        id: announcements.id,
        title: announcements.title,
        content: announcements.content,
        authorId: announcements.authorId,
        author: user.name,
        createdAt: announcements.createdAt,
        messageId: announcements.messageId,
        channelId: chatMessages.channelId,
        readAt: announcementReads.readAt,
      })
      .from(announcements)
      .leftJoin(user, eq(user.id, announcements.authorId))
      .leftJoin(chatMessages, eq(chatMessages.id, announcements.messageId))
      .leftJoin(
        announcementReads,
        and(
          eq(announcementReads.announcementId, announcements.id),
          eq(announcementReads.userId, actor.userId)
        )
      )
      .where(eq(announcements.id, input.id))
    if (!row) throw new Refusal("找不到這則公告")
    const mayCount =
      row.channelId &&
      (row.authorId === actor.userId || (await isAdmin(actor, "portal")))
    return {
      id: row.id,
      title: row.title,
      content: row.content,
      author: row.author,
      created_at: row.createdAt.toISOString(),
      read: !!row.readAt,
      message_id: row.messageId,
      channel_id: row.channelId,
      readers: mayCount ? await readersOf(row.id, row.channelId!) : null,
    }
  },
})

/**
 * The announcements among these WinLab messages, for one reader: the
 * announcement id, whether it is unread for them (at any age: the page marks
 * only unread ones read, so an age limit here would lose their reads) and,
 * for its author or a portal admin, how many people in the channel read it.
 */
export async function announcementMarks(actor: Actor, messageIds: string[]) {
  const marks = new Map<
    string,
    {
      id: string
      unread: boolean
      readers: { read: number; members: number } | null
    }
  >()
  if (!messageIds.length) return marks
  const rows = await db
    .select({
      id: announcements.id,
      messageId: announcements.messageId,
      authorId: announcements.authorId,
      channelId: chatMessages.channelId,
      readAt: announcementReads.readAt,
    })
    .from(announcements)
    .innerJoin(chatMessages, eq(chatMessages.id, announcements.messageId))
    .leftJoin(
      announcementReads,
      and(
        eq(announcementReads.announcementId, announcements.id),
        eq(announcementReads.userId, actor.userId)
      )
    )
    .where(inArray(announcements.messageId, messageIds))
  if (!rows.length) return marks
  const admin = await isAdmin(actor, "portal")
  const counted = rows.filter((r) => admin || r.authorId === actor.userId)
  const counts = counted.length
    ? await db
        .select({
          id: announcements.id,
          read: sql<number>`count(${announcementReads.userId})::int`,
          members: sql<number>`count(*)::int`,
        })
        .from(announcements)
        .innerJoin(chatMessages, eq(chatMessages.id, announcements.messageId))
        .innerJoin(
          chatMembers,
          and(
            eq(chatMembers.channelId, chatMessages.channelId),
            sql`${chatMembers.userId} is not null`
          )
        )
        .leftJoin(
          announcementReads,
          and(
            eq(announcementReads.announcementId, announcements.id),
            eq(announcementReads.userId, chatMembers.userId)
          )
        )
        .where(
          inArray(
            announcements.id,
            counted.map((r) => r.id)
          )
        )
        .groupBy(announcements.id)
    : []
  const countOf = new Map(counts.map((c) => [c.id, c]))
  for (const r of rows) {
    const c = countOf.get(r.id)
    marks.set(r.messageId!, {
      id: r.id,
      unread: !r.readAt,
      readers: c ? { read: c.read, members: c.members } : null,
    })
  }
  return marks
}

/** Who in the channel has read an announcement (the latest first), and who has
 * not (by name). Members only: a read mark is a person's. */
export async function readersOf(id: string, channelId: string) {
  const people = await db
    .select({
      id: user.id,
      name: user.name,
      avatar: memberAvatars.version,
      readAt: announcementReads.readAt,
    })
    .from(chatMembers)
    .innerJoin(user, eq(user.id, chatMembers.userId))
    .leftJoin(memberAvatars, eq(memberAvatars.userId, user.id))
    .leftJoin(
      announcementReads,
      and(
        eq(announcementReads.announcementId, id),
        eq(announcementReads.userId, chatMembers.userId)
      )
    )
    .where(eq(chatMembers.channelId, channelId))
    .orderBy(user.name)
  const person = (p: (typeof people)[number]) => ({
    id: p.id,
    name: p.name,
    avatar: p.avatar,
  })
  const read = people
    .flatMap((p) => (p.readAt ? [{ ...person(p), at: p.readAt }] : []))
    .sort((a, b) => b.at.getTime() - a.at.getTime())
  return {
    read: read.length,
    members: people.length,
    unread: people.filter((p) => !p.readAt).map(person),
    read_by: read.map(({ at, ...p }) => ({ ...p, read_at: at.toISOString() })),
  }
}

export const markAnnouncementRead = defineAction({
  name: "mark_announcement_read",
  title: "公告標成已讀",
  description:
    "Marks an announcement read (or unread, with unread true) for the signed-in member, as if they had opened it on /inbox. Only when the member says so: an agent reading an announcement is not the member reading it.",
  kind: "mutation",
  idempotent: true,
  live: true,
  input: z.object({ id, unread: z.boolean().default(false) }),
  run: async (actor, input) => {
    const [post] = await db
      .select({
        authorId: announcements.authorId,
        messageId: announcements.messageId,
        channelId: chatMessages.channelId,
      })
      .from(announcements)
      .leftJoin(chatMessages, eq(chatMessages.id, announcements.messageId))
      .where(eq(announcements.id, input.id))
    if (!post) throw new Refusal("找不到這則公告")
    await db.transaction(async (tx) => {
      const changed = input.unread
        ? await tx
            .delete(announcementReads)
            .where(
              and(
                eq(announcementReads.userId, actor.userId),
                eq(announcementReads.announcementId, input.id)
              )
            )
            .returning({ id: announcementReads.announcementId })
        : await tx
            .insert(announcementReads)
            .values({ userId: actor.userId, announcementId: input.id })
            .onConflictDoNothing()
            .returning({ id: announcementReads.announcementId })
      if (!changed.length || !post.channelId) return
      // The open chat pages of the reader, and of those who see the count
      // (its author and the portal admins in the channel), follow at once.
      const followers = await tx
        .select({ userId: chatMembers.userId })
        .from(chatMembers)
        .where(
          and(
            eq(chatMembers.channelId, post.channelId),
            or(
              eq(chatMembers.userId, actor.userId),
              post.authorId ? eq(chatMembers.userId, post.authorId) : undefined,
              inArray(
                chatMembers.userId,
                tx
                  .select({ id: admins.userId })
                  .from(admins)
                  .where(eq(admins.app, "portal"))
              )
            )
          )
        )
      await queueChatEvents(
        tx,
        "chat.read",
        { channelId: post.channelId, messageId: post.messageId },
        { users: followers.flatMap((f) => f.userId ?? []), agents: [] }
      )
    })
    return { id: input.id, unread: input.unread }
  },
})
