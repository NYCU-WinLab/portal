import { Refusal } from "./define"
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm"
import { z } from "zod"

import { defineAction } from "@/lib/actions/define"
import { queueMail } from "@/lib/actions/mail"
import { queuePush } from "@/lib/actions/push"
import { mailStatus } from "@/lib/mail-outbox"
import { mailBody } from "@/lib/mail-body"
import { db } from "@/lib/db"
import {
  announcementReads,
  announcements,
  mailOutbox,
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
    "Posts an announcement to the lab board, for portal admins only. notify=true also mails it to every current lab member (the Keycloak /lab-member groups, alumni left out), once; notify=false posts quietly. Mail cannot be recalled, so confirm the wording and whether to notify with the member first.",
  kind: "mutation",
  input: z.object({ title, content, notify: z.boolean().default(false) }),
  run: async (actor, post) => {
    const bcc = post.notify ? await labEmails() : []
    if (post.notify && bcc.length === 0)
      throw new Refusal("找不到實驗室成員的信箱，沒有發出")
    return db.transaction(async (tx) => {
      const mailId = post.notify
        ? await queueMail(tx, {
            kind: "announcement",
            to: [],
            bcc,
            ...announcementMail(post),
          })
        : null
      const [created] = await tx
        .insert(announcements)
        .values({
          title: post.title,
          content: post.content,
          authorId: actor.userId,
          mailId,
        })
        .returning({ id: announcements.id, title: announcements.title })
      // The members it was mailed to also get it on their devices.
      if (bcc.length) {
        const people = await tx
          .select({ id: user.id })
          .from(user)
          .where(inArray(user.email, bcc))
        await queuePush(
          tx,
          "announcement",
          created.id,
          people.map((p) => p.id).filter((id) => id !== actor.userId)
        )
      }
      return { ...created, mailedTo: bcc.length }
    })
  },
})

export const updateAnnouncement = defineAction({
  name: "update_announcement",
  admin: "portal",
  title: "編輯公告",
  description:
    "Changes an announcement's title and content, for portal admins only. Never mails again, even when the post was mailed; members see the change on the board.",
  kind: "mutation",
  input: z.object({ id, title, content }),
  run: async (actor, { id, title, content }) => {
    const [updated] = await db
      .update(announcements)
      .set({ title, content, updatedAt: sql`now()` })
      .where(eq(announcements.id, id))
      .returning({ id: announcements.id })
    if (!updated) throw new Refusal("找不到這則公告")
    return updated
  },
})

export const deleteAnnouncement = defineAction({
  name: "delete_announcement",
  admin: "portal",
  title: "刪除公告",
  description:
    "Deletes an announcement from the board, for portal admins only. Mail already sent stays in members' inboxes; mail still queued is not sent.",
  kind: "mutation",
  idempotent: true,
  input: z.object({ id }),
  run: async (actor, { id }) => {
    return db.transaction(async (tx) => {
      const [removed] = await tx
        .delete(announcements)
        .where(eq(announcements.id, id))
        .returning({ id: announcements.id, mailId: announcements.mailId })
      if (!removed) throw new Refusal("找不到這則公告")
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

/** Announcements count as unread for this long, at most. */
const UNREAD_DAYS = 30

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
    "One lab announcement by id (from list_announcements or list_my_inbox): title, full content, author, created_at and whether the member has read it on the web. Reading it here does not mark it read.",
  kind: "query",
  input: z.object({ id }),
  run: async (actor, input) => {
    const [row] = await db
      .select({
        id: announcements.id,
        title: announcements.title,
        content: announcements.content,
        author: user.name,
        createdAt: announcements.createdAt,
        readAt: announcementReads.readAt,
      })
      .from(announcements)
      .leftJoin(user, eq(user.id, announcements.authorId))
      .leftJoin(
        announcementReads,
        and(
          eq(announcementReads.announcementId, announcements.id),
          eq(announcementReads.userId, actor.userId)
        )
      )
      .where(eq(announcements.id, input.id))
    if (!row) throw new Refusal("找不到這則公告")
    return {
      id: row.id,
      title: row.title,
      content: row.content,
      author: row.author,
      created_at: row.createdAt.toISOString(),
      read: !!row.readAt,
    }
  },
})

export const markAnnouncementRead = defineAction({
  name: "mark_announcement_read",
  title: "公告標成已讀",
  description:
    "Marks an announcement read (or unread, with unread true) for the signed-in member, as if they had opened it on /inbox. Only when the member says so: an agent reading an announcement is not the member reading it.",
  kind: "mutation",
  idempotent: true,
  quiet: true,
  input: z.object({ id, unread: z.boolean().default(false) }),
  run: async (actor, input) => {
    const [exists] = await db
      .select({ id: announcements.id })
      .from(announcements)
      .where(eq(announcements.id, input.id))
    if (!exists) throw new Refusal("找不到這則公告")
    if (input.unread)
      await db
        .delete(announcementReads)
        .where(
          and(
            eq(announcementReads.userId, actor.userId),
            eq(announcementReads.announcementId, input.id)
          )
        )
    else
      await db
        .insert(announcementReads)
        .values({ userId: actor.userId, announcementId: input.id })
        .onConflictDoNothing()
    return { id: input.id, unread: input.unread }
  },
})
