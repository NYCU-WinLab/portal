import { and, eq, gt, isNull } from "drizzle-orm"
import { z } from "zod"

import { listMembers } from "@/lib/actions/admins"
import { type Actor, defineAction, Refusal } from "@/lib/actions/define"
import {
  access,
  chainOf,
  type Node,
  nodeId,
  requireCloud,
} from "@/lib/actions/files"
import { recordFileEvent } from "@/lib/actions/files-events"
import {
  countAccess,
  LINK_DOWNLOADS_PER_HOUR,
  LINK_OPENS_PER_HOUR,
  recordAccess,
} from "@/lib/actions/files-usage"
import { db } from "@/lib/db"
import {
  account,
  cloudLinks as links,
  cloudNodes as nodes,
  cloudShares as shares,
  user,
} from "@/lib/db/schema"
import { downloadUrl, linkIdOf, linkToken } from "@/lib/files"
import { projectGroups, systemAccountIds } from "@/lib/keycloak"
import { RateLimited } from "@/lib/refusal"

// Who else may use a file or folder in the lab's own cloud. Only its owner
// decides, so a share never passes itself on.

const LINK_DAYS = [1, 7, 30, 90, 365] as const
const DEFAULT_LINK_DAYS = 30

const shareRole = z
  .enum(["viewer", "editor"])
  .describe(
    "viewer reads and downloads; editor also adds, renames, moves and deletes"
  )

const linkUrl = (id: string) =>
  `${(process.env.BETTER_AUTH_URL ?? "").replace(/\/+$/, "")}/cloud/link/${linkToken(id)}`

const shownLink = (link: typeof links.$inferSelect) => ({
  url: linkUrl(link.id),
  expires: link.expiresAt,
})

/** The shares set on this very file or folder, and its link. */
async function sharesOf(id: string) {
  const [rows, [link]] = await Promise.all([
    db
      .select({ share: shares, name: user.name })
      .from(shares)
      .leftJoin(user, eq(user.id, shares.userId))
      .where(eq(shares.nodeId, id))
      .orderBy(shares.createdAt),
    db
      .select()
      .from(links)
      .where(and(eq(links.nodeId, id), gt(links.expiresAt, new Date()))),
  ])
  const groups = rows.some((r) => r.share.groupId)
    ? await projectGroups().catch(() => [])
    : []
  return {
    id,
    shares: rows.map(({ share, name }) => {
      const group = groups.find((g) => g.id === share.groupId)
      return {
        share_id: share.id,
        kind: share.userId ? ("member" as const) : ("group" as const),
        user_id: share.userId,
        group: group?.name ?? null,
        name: (share.userId ? name : group?.label) ?? "專案群組",
        role: share.role as "viewer" | "editor",
      }
    }),
    link: link ? shownLink(link) : null,
  }
}

export const listFileShares = defineAction({
  name: "list_file_shares",
  title: "分享對象",
  description:
    "Who a file or folder in the lab's own cloud is shared with (members and project groups, each with share_id and role) and its public link, if it has one. Only its owner may ask. Shares set on a folder above it are listed on that folder.",
  kind: "query",
  input: z.object({ id: nodeId }),
  run: async (actor, { id }) => {
    requireCloud(actor)
    await access(actor, id, "owner")
    return sharesOf(id)
  },
})

export const shareFile = defineAction({
  name: "share_file",
  title: "分享",
  description:
    "Shares a file or folder the member owns in the lab's own cloud, with everything in it, with one member (user_id from list_members) or one project group (its slug from list_project_groups; whoever is in the group at the time). Sharing again with the same one changes the role. Returns everyone it is shared with.",
  kind: "mutation",
  idempotent: true,
  input: z.object({
    id: nodeId,
    user_id: z.uuid("找不到這位成員").optional(),
    group: z.string().trim().min(1).max(200).optional(),
    role: shareRole,
  }),
  run: async (actor, { id, user_id, group, role }) => {
    requireCloud(actor)
    const { node } = await access(actor, id, "owner")
    if (!user_id === !group) throw new Refusal("選一位成員或一個專案群組")
    if (user_id) {
      if (user_id === actor.userId) throw new Refusal("這本來就是你的")
      // The list members see: a test account and a person never meet.
      const people = await listMembers.run(actor, {})
      if (!people.some((p) => p.id === user_id && p.active))
        throw new Refusal("找不到這位成員")
      await db.transaction(async (tx) => {
        await tx
          .insert(shares)
          .values({ nodeId: id, userId: user_id, role })
          .onConflictDoUpdate({
            target: [shares.nodeId, shares.userId],
            set: { role },
          })
        await recordFileEvent(tx, shareEvent("share", actor, node, user_id))
      })
    } else {
      const found = (await projectGroups()).find((g) => g.name === group)
      if (!found) throw new Refusal("找不到這個專案群組")
      const [me] = await db
        .select({ sub: account.accountId })
        .from(account)
        .where(
          and(
            eq(account.userId, actor.userId),
            eq(account.providerId, "keycloak")
          )
        )
      if (!me || (await systemAccountIds()).has(me.sub))
        throw new Refusal("測試帳號不能分享給專案群組")
      await db.transaction(async (tx) => {
        await tx
          .insert(shares)
          .values({ nodeId: id, groupId: found.id, role })
          .onConflictDoUpdate({
            target: [shares.nodeId, shares.groupId],
            set: { role },
          })
        await recordFileEvent(
          tx,
          shareEvent("share", actor, node, `group:${found.name}`)
        )
      })
    }
    return sharesOf(id)
  },
})

export const unshareFile = defineAction({
  name: "unshare_file",
  title: "停止分享",
  description:
    "Ends one share (share_id from list_file_shares) of a file or folder the member owns in the lab's own cloud. Returns who it is still shared with.",
  kind: "mutation",
  idempotent: true,
  input: z.object({ id: nodeId, share_id: z.uuid("找不到這個分享") }),
  run: async (actor, { id, share_id }) => {
    requireCloud(actor)
    const { node } = await access(actor, id, "owner")
    const which = and(eq(shares.id, share_id), eq(shares.nodeId, id))
    // The event names a group as sharing it did; Keycloak is asked before
    // the transaction so no connection waits on it. A group Keycloak no
    // longer knows, or Keycloak down, falls back to its id.
    const [before] = await db
      .select({ groupId: shares.groupId })
      .from(shares)
      .where(which)
    const groupName = before?.groupId
      ? (await projectGroups().catch(() => [])).find(
          (g) => g.id === before.groupId
        )?.name
      : undefined
    await db.transaction(async (tx) => {
      const [gone] = await tx.delete(shares).where(which).returning()
      if (gone)
        await recordFileEvent(
          tx,
          shareEvent(
            "unshare",
            actor,
            node,
            gone.userId ??
              `group:${(gone.groupId === before?.groupId && groupName) || gone.groupId}`
          )
        )
    })
    return sharesOf(id)
  },
})

export const createFileLink = defineAction({
  name: "create_file_link",
  title: "建立連結",
  description: `Makes a public link to a file or folder the member owns in the lab's own cloud: anyone who has it can look and download without signing in, until it expires. days is one of ${LINK_DAYS.join(", ")} (default ${DEFAULT_LINK_DAYS}). Called again, it keeps the same address and sets the new end. It reaches people outside the lab: confirm with the member first.`,
  kind: "mutation",
  input: z.object({
    id: nodeId,
    days: z
      .union(LINK_DAYS.map((d) => z.literal(d)))
      .default(DEFAULT_LINK_DAYS),
  }),
  run: async (actor, { id, days }) => {
    requireCloud(actor)
    const { node } = await access(actor, id, "owner")
    const expiresAt = new Date(Date.now() + days * 24 * 3600_000)
    return db.transaction(async (tx) => {
      const [old] = await tx
        .select()
        .from(links)
        .where(eq(links.nodeId, id))
        .for("update")
      // An ended link never comes back to life under its old address.
      if (old && old.expiresAt <= new Date())
        await tx.delete(links).where(eq(links.id, old.id))
      const [row] = await tx
        .insert(links)
        .values({ nodeId: id, expiresAt })
        .onConflictDoUpdate({ target: links.nodeId, set: { expiresAt } })
        .returning()
      await recordFileEvent(tx, shareEvent("share", actor, node, "link"))
      return { id, ...shownLink(row) }
    })
  },
})

export const removeFileLink = defineAction({
  name: "remove_file_link",
  title: "關閉連結",
  description:
    "Ends the public link of a file or folder the member owns in the lab's own cloud. The old address never works again; a new link gets a new one.",
  kind: "mutation",
  idempotent: true,
  input: z.object({ id: nodeId }),
  run: async (actor, { id }) => {
    requireCloud(actor)
    const { node } = await access(actor, id, "owner")
    await db.transaction(async (tx) => {
      const gone = await tx
        .delete(links)
        .where(eq(links.nodeId, id))
        .returning({ id: links.id })
      if (gone.length)
        await recordFileEvent(tx, shareEvent("unshare", actor, node, "link"))
    })
    return { id, link: null }
  },
})

function shareEvent(
  kind: "share" | "unshare",
  actor: Actor,
  node: Node,
  detail: string
) {
  return {
    kind,
    actorId: actor.userId,
    nodeId: node.id,
    nodeName: node.name,
    spaceId: node.spaceId,
    detail,
  }
}

/**
 * What a link shows to someone who may have no account, so it is no action:
 * the shared file or folder, or something inside it. Null for a link that is
 * wrong, ended or closed, and for anything outside it, all alike.
 */
export async function openLink(
  token: string,
  inside?: string,
  /** False for the download route, which records a download instead. */
  opening = true,
  /** Who opens it, when they are signed in; a download by link is otherwise anonymous. */
  actorId: string | null = null
) {
  const linkId = linkIdOf(token)
  if (!linkId || (inside && !nodeId.safeParse(inside).success)) return null
  const [link] = await db
    .select()
    .from(links)
    .where(and(eq(links.id, linkId), gt(links.expiresAt, new Date())))
  if (!link) return null
  const chain = await chainOf(db, inside ?? link.nodeId)
  const at = chain.findIndex((s) => s.id === link.nodeId)
  if (at < 0 || chain.some((s) => s.trashed)) return null
  const [node] = await db.select().from(nodes).where(eq(nodes.id, chain[0].id))
  if (!node) return null
  if (opening) {
    const opens = await countAccess({
      linkId: link.id,
      kind: "link_open",
      since: new Date(Date.now() - 3600e3),
    })
    if (opens >= LINK_OPENS_PER_HOUR)
      throw new RateLimited("這個連結最近被開太多次，請稍後再試", 3600)
    await recordAccess(db, { kind: "link_open", linkId: link.id })
  }
  const entries =
    node.kind === "folder"
      ? await db
          .select({
            id: nodes.id,
            name: nodes.name,
            kind: nodes.kind,
            size: nodes.size,
            modified: nodes.updatedAt,
          })
          .from(nodes)
          .where(and(eq(nodes.parentId, node.id), isNull(nodes.trashedAt)))
          .orderBy(nodes.kind, nodes.name)
      : []
  return {
    node: { id: node.id, name: node.name, kind: node.kind, size: node.size },
    trail: chain
      .slice(0, at + 1)
      .reverse()
      .map(({ id, name }) => ({ id, name })),
    entries: entries.sort(
      (a, b) => Number(a.kind === "file") - Number(b.kind === "file")
    ),
    download: async () => {
      if (node.kind !== "file") return null
      const downloads = await countAccess({
        linkId: link.id,
        kind: "link_download",
        since: new Date(Date.now() - 3600e3),
      })
      if (downloads >= LINK_DOWNLOADS_PER_HOUR)
        throw new RateLimited("這個連結最近被下載太多次，請稍後再試", 3600)
      const url = await downloadUrl(node.objectId!, node.name)
      // Not one transaction, as in getFileDownload.
      await recordFileEvent(db, {
        kind: "link_open",
        actorId,
        nodeId: node.id,
        nodeName: node.name,
        spaceId: node.spaceId,
      })
      await recordAccess(db, { kind: "link_download", linkId: link.id })
      return url
    },
  }
}
