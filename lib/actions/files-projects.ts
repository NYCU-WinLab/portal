import { and, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm"
import { z } from "zod"

import { isAdmin } from "@/lib/actions/authz"
import { type Actor, defineAction, Refusal } from "@/lib/actions/define"
import { groupsOf, nodeId, projectTop, requireCloud } from "@/lib/actions/files"
import { projectBytes } from "@/lib/actions/files-space"
import { db, type Db } from "@/lib/db"
import {
  account,
  chatChannels,
  cloudNodes as nodes,
  cloudSpaces as spaces,
  cloudUploads as uploads,
  user,
} from "@/lib/db/schema"
import { checkedName } from "@/lib/file-names"
import {
  type ProjectGroup,
  projectGroupMemberIds,
  projectGroups,
} from "@/lib/keycloak"

// Issue 786: every Keycloak project group has one shared folder in the
// lab's own cloud, with the people of the group. Its space is the project's,
// not a member's: it counts against the project's own limit, and nobody owns
// it, so its files are not shared out or linked. The sync that keeps project
// channels in step (project-channels.ts) keeps these too, on the same pass.
//
// A project ends when its owner or a portal admin archives it: from then on
// it is read only for the people who were in it at that moment, out of the
// everyday list, still found and downloadable, and nothing is deleted. Its
// chat channel is archived and comes back with it. A group gone from
// Keycloak archives its folder by itself, never deletes it.

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0]
type Space = typeof spaces.$inferSelect

/** The folder name for a group: its label, as a file name may be. */
export function folderNameOf(group: Pick<ProjectGroup, "label" | "name">) {
  const label = [...(group.label.trim() || group.name)].slice(0, 80).join("")
  const checked = checkedName(label.replaceAll("/", "／"))
  return "name" in checked ? checked.name : group.name
}

export type SpaceSync = {
  created: number
  renamed: number
  archived: number
  restored: number
}

/**
 * Brings the project spaces in step with the groups, inside the channel
 * sync's transaction. userOf maps Keycloak ids to portal accounts. A space
 * someone archived stays as it is; one the sync archived (its group left
 * Keycloak) comes back with its group. mayArchive is false when too many
 * groups vanished at once to trust the read. Returns the groups whose
 * project someone archived, so their channels stay archived too.
 */
export async function syncProjectSpaces(
  tx: Tx,
  groups: ProjectGroup[],
  userOf: Map<string, string>,
  mayArchive: boolean
): Promise<{ result: SpaceSync; held: Set<string> }> {
  const result: SpaceSync = { created: 0, renamed: 0, archived: 0, restored: 0 }
  const rows = await tx.select().from(spaces).where(isNotNull(spaces.groupId))
  const byGroup = new Map(rows.map((row) => [row.groupId!, row]))
  const held = new Set(
    rows.flatMap((row) =>
      row.archivedAt && row.archivedBy ? [row.groupId!] : []
    )
  )

  for (const group of groups) {
    const name = folderNameOf(group)
    const memberIds = group.memberIds.flatMap((sub) => userOf.get(sub) ?? [])
    let space = byGroup.get(group.id)
    if (!space) {
      ;[space] = await tx
        .insert(spaces)
        .values({ groupId: group.id, memberIds })
        .returning()
      await tx.insert(nodes).values({ spaceId: space.id, kind: "folder", name })
      result.created++
      continue
    }
    if (!held.has(group.id)) {
      const back = space.archivedAt !== null
      const same =
        memberIds.length === space.memberIds.length &&
        memberIds.every((id) => space!.memberIds.includes(id))
      if (back || !same)
        await tx
          .update(spaces)
          .set({ memberIds, archivedAt: null, archivedBy: null })
          .where(eq(spaces.id, space.id))
      if (back) result.restored++
    }
    const top = await projectTop(tx, space.id)
    if (!top)
      await tx.insert(nodes).values({ spaceId: space.id, kind: "folder", name })
    else if (top.name !== name) {
      await tx
        .update(nodes)
        .set({ name, updatedAt: new Date() })
        .where(eq(nodes.id, top.id))
      result.renamed++
    }
  }

  const present = new Set(groups.map((g) => g.id))
  const gone = rows.filter((r) => !r.archivedAt && !present.has(r.groupId!))
  if (mayArchive && gone.length) {
    await tx
      .update(spaces)
      .set({ archivedAt: new Date(), archivedBy: null })
      .where(
        inArray(
          spaces.id,
          gone.map((r) => r.id)
        )
      )
    result.archived = gone.length
  }
  return { result, held }
}

/** The project whose top folder this is, or not found. */
async function projectAt(id: string) {
  const [row] = await db
    .select({ space: spaces, top: nodes })
    .from(nodes)
    .innerJoin(spaces, eq(spaces.id, nodes.spaceId))
    .where(
      and(eq(nodes.id, id), isNull(nodes.parentId), isNotNull(spaces.groupId))
    )
  if (!row) throw new Refusal("找不到這個專案")
  return row
}

/** Its owner and the portal admins may archive it; nobody else is told it
 * exists unless they are in it. */
async function requireArchiver(actor: Actor, space: Space) {
  if (space.ownerId === actor.userId || (await isAdmin(actor, "portal"))) return
  const reads = space.archivedAt
    ? space.memberIds.includes(actor.userId)
    : (await groupsOf(actor, false)).includes(space.groupId!)
  throw new Refusal(reads ? "只有專案負責人或管理員能封存" : "找不到這個專案")
}

/** The portal accounts of some Keycloak ids. */
async function accountsOf(subs: string[]) {
  if (!subs.length) return []
  const rows = await db
    .select({ userId: account.userId })
    .from(account)
    .where(
      and(eq(account.providerId, "keycloak"), inArray(account.accountId, subs))
    )
  return rows.map((r) => r.userId)
}

const usedSql = (spaceId: unknown) => sql<string>`(
  (select coalesce(sum(size), 0) from ${nodes} where space_id = ${spaceId})
  + (select coalesce(sum(size), 0) from ${uploads} where space_id = ${spaceId}))`

export const listProjects = defineAction({
  name: "list_projects",
  title: "專案資料夾",
  description:
    "The signed-in member's project folders in the lab's own cloud, one per Keycloak project group they are in: folder_id (open it with list_files), name, archived (read only, kept for the people who were in it), when it was archived, its owner, stored and limit in bytes, and can_archive. Archived projects come only with archived true.",
  kind: "query",
  input: z.object({
    archived: z
      .boolean()
      .default(false)
      .describe("True for the archived projects instead of the open ones"),
  }),
  run: async (actor, { archived }) => {
    requireCloud(actor)
    const groups = archived ? [] : await groupsOf(actor, false)
    const mine = archived
      ? and(
          isNotNull(spaces.archivedAt),
          sql`${actor.userId} = any(${spaces.memberIds})`
        )
      : groups.length
        ? and(isNull(spaces.archivedAt), inArray(spaces.groupId, groups))
        : sql`false`
    const rows = await db
      .select({
        space: spaces,
        top: nodes,
        owner: user.name,
        stored: usedSql(spaces.id),
      })
      .from(spaces)
      .innerJoin(
        nodes,
        and(eq(nodes.spaceId, spaces.id), isNull(nodes.parentId))
      )
      .leftJoin(user, eq(user.id, spaces.ownerId))
      .where(mine)
      .orderBy(archived ? sql`${spaces.archivedAt} desc` : nodes.name)
    const admin = await isAdmin(actor, "portal")
    return {
      projects: rows.map(({ space, top, owner, stored }) => ({
        folder_id: top.id,
        name: top.name,
        archived: space.archivedAt !== null,
        archived_at: space.archivedAt,
        owner,
        stored: Number(stored),
        limit: space.quotaBytes ?? projectBytes(),
        can_archive: admin || space.ownerId === actor.userId,
      })),
    }
  },
})

/** Archives or brings back the project's chat channel with its folder. */
const channelOf = (tx: Tx, groupId: string, archivedAt: Date | null) =>
  tx
    .update(chatChannels)
    .set({ archivedAt })
    .where(eq(chatChannels.keycloakGroupId, groupId))

export const archiveProject = defineAction({
  name: "archive_project",
  title: "封存專案",
  description:
    "Archives a project's folder in the lab's own cloud, for its owner or a portal admin: it becomes read only for the people in the project now, leaves their everyday list (list_projects with archived true lists it), stays searchable and downloadable, and nothing is deleted. The project's chat channel is archived with it. unarchive_project undoes it. id is the project's folder_id from list_projects.",
  kind: "mutation",
  idempotent: true,
  input: z.object({ id: nodeId }),
  run: async (actor, { id }) => {
    requireCloud(actor)
    const { space, top } = await projectAt(id)
    await requireArchiver(actor, space)
    if (space.archivedAt) return { folder_id: top.id, archived: true }
    // Who is in it at this moment, read now; the last sync's list when the
    // group is gone or Keycloak does not answer.
    let memberIds = space.memberIds
    try {
      const subs = await projectGroupMemberIds(space.groupId!)
      if (subs) memberIds = await accountsOf(subs)
    } catch {}
    const now = new Date()
    await db.transaction(async (tx) => {
      await tx
        .update(spaces)
        .set({ archivedAt: now, archivedBy: actor.userId, memberIds })
        .where(and(eq(spaces.id, space.id), isNull(spaces.archivedAt)))
      await channelOf(tx, space.groupId!, now)
    })
    return { folder_id: top.id, archived: true }
  },
})

export const unarchiveProject = defineAction({
  name: "unarchive_project",
  title: "取消封存專案",
  description:
    "Brings an archived project's folder back in the lab's own cloud, for its owner or a portal admin: the people in its Keycloak group may change it again, and its chat channel comes back. Refused when the group is gone from Keycloak. id is the project's folder_id.",
  kind: "mutation",
  idempotent: true,
  input: z.object({ id: nodeId }),
  run: async (actor, { id }) => {
    requireCloud(actor)
    const { space, top } = await projectAt(id)
    await requireArchiver(actor, space)
    if (!space.archivedAt) return { folder_id: top.id, archived: false }
    const group = (await projectGroups()).find((g) => g.id === space.groupId)
    if (!group) throw new Refusal("這個專案的群組已經不在，不能取消封存")
    const memberIds = await accountsOf(group.memberIds)
    await db.transaction(async (tx) => {
      await tx
        .update(spaces)
        .set({ archivedAt: null, archivedBy: null, memberIds })
        .where(eq(spaces.id, space.id))
      await channelOf(tx, space.groupId!, null)
    })
    return { folder_id: top.id, archived: false }
  },
})

const GB = 1024 ** 3

export const updateProject = defineAction({
  name: "update_project",
  title: "設定專案",
  description:
    "For portal admins: sets a project's owner (owner_id, a portal member id; null for none, and then only admins may archive it) and its limit in GB (limit_gb; null for the default). Leave a field out to keep it. id is the project's folder_id, from get_cloud_usage.",
  kind: "mutation",
  idempotent: true,
  admin: "portal",
  input: z.object({
    id: nodeId,
    owner_id: z.uuid("找不到這個成員").nullable().optional(),
    limit_gb: z
      .number()
      .int("上限要是整數")
      .min(1, "上限至少 1 GB")
      .max(2000, "上限最多 2000 GB")
      .nullable()
      .optional(),
  }),
  run: async (actor, input) => {
    requireCloud(actor)
    const { space, top } = await projectAt(input.id)
    if (input.owner_id === undefined && input.limit_gb === undefined)
      throw new Refusal("沒有要改的設定")
    if (input.owner_id) {
      const [found] = await db
        .select({ id: user.id })
        .from(user)
        .where(eq(user.id, input.owner_id))
      if (!found) throw new Refusal("找不到這個成員")
    }
    const [row] = await db
      .update(spaces)
      .set({
        ...(input.owner_id !== undefined && { ownerId: input.owner_id }),
        ...(input.limit_gb !== undefined && {
          quotaBytes: input.limit_gb === null ? null : input.limit_gb * GB,
        }),
      })
      .where(eq(spaces.id, space.id))
      .returning()
    return {
      folder_id: top.id,
      owner_id: row.ownerId,
      limit: row.quotaBytes ?? projectBytes(),
    }
  },
})
