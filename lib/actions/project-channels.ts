import {
  and,
  asc,
  eq,
  inArray,
  isNotNull,
  isNull,
  notInArray,
  or,
  sql,
} from "drizzle-orm"

import { announceChange } from "@/lib/actions/changes"
import { syncProjectSpaces } from "@/lib/actions/files-projects"
import { db } from "@/lib/db"
import {
  account,
  agents,
  announcements,
  chatChannels,
  chatMembers,
  chatMessages,
  chatThreadFollows,
} from "@/lib/db/schema"
import {
  labDirectory,
  type ProjectGroup,
  projectGroups,
  systemAccountIds,
} from "@/lib/keycloak"
import { emitErrorLog, setSpanAttributes, traced } from "@/lib/otel"

// Issue 513: every project group under /winlab-projects in Keycloak has one
// private chat channel, and its members follow the group. Keycloak sends no
// event, so a timer in the server process reads the groups in one pass
// through projectGroups() (the 10-minute cache issue 495 made, shared with
// list_project_groups) and brings the channels in step. A member opening
// /chat never waits on Keycloak, and Keycloak sees no extra calls.
//
// The channel is keyed by the Keycloak group id, so a renamed group keeps
// its channel and history under the new name. A deleted group's channel is
// archived, never deleted: its messages stay readable by its members, and an
// archived channel takes no new messages.

/** How often the sync runs. With the 10-minute cache in front of Keycloak,
 * a change made there shows up within about 15 minutes. */
const SYNC_EVERY_MS = 5 * 60_000

/** More groups than this vanishing in one run looks like a bad read, not
 * real deletes: archive none of them and log an error instead. */
const MAX_ARCHIVED_PER_RUN = 3

const LOCK = 513_001

// Issue 517: the WinLab channel holds every current lab member (the
// Keycloak /lab-member directory, alumni left out) and carries the lab's
// announcements. The same run keeps it in step, keyed by this fixed value
// in keycloak_group_id (a path, so it never meets a Keycloak group id).
export const WINLAB_KEY = "/lab-member"
export const WINLAB_NAME = "WinLab"

/** A read giving fewer current members than this share of the people in
 * the WinLab channel looks like a bad read: add, but remove nobody. */
const MIN_KEPT_SHARE = 0.5

/** The current lab members, by Keycloak id (the OIDC sub). */
export type LabRoster = { memberIds: string[] }

/** The channel name for a group: its label, or its slug when it has none
 * (projectGroups already falls back), cut to the 80 characters a channel
 * name may have. */
export const channelNameOf = (group: Pick<ProjectGroup, "label" | "name">) =>
  [...(group.label.trim() || group.name)].slice(0, 80).join("")

export type SyncResult = {
  groups: number
  created: number
  renamed: number
  archived: number
  restored: number
  added: number
  removed: number
  agentsRemoved: number
  /** Archives skipped because too many groups vanished at once. */
  archiveSkipped: number
  /** Old announcements moved into the WinLab channel as messages. */
  moved: number
  /** WinLab removals skipped because the lab read looked too small. */
  removeSkipped: number
  /** Project folders in the cloud (issue 786). */
  folders: {
    created: number
    renamed: number
    archived: number
    restored: number
  }
}

/**
 * Brings the project channels in step with the groups given (all of
 * /winlab-projects, from projectGroups). Group members are matched to
 * portal accounts by their Keycloak id; someone who never signed in to the
 * portal has no account yet and joins on the first run after they do.
 */
export async function syncProjectChannels(
  groups: ProjectGroup[],
  lab?: LabRoster,
  /** The same groups with every account in them, test accounts too, for
   * the cloud's project folders; the channels' groups when not given. */
  folderGroups: ProjectGroup[] = groups
): Promise<SyncResult> {
  const result: SyncResult = {
    groups: groups.length,
    created: 0,
    renamed: 0,
    archived: 0,
    restored: 0,
    added: 0,
    removed: 0,
    agentsRemoved: 0,
    archiveSkipped: 0,
    moved: 0,
    removeSkipped: 0,
    folders: { created: 0, renamed: 0, archived: 0, restored: 0 },
  }
  // An empty list is a bad read (the root group is never emptied): change
  // nothing rather than archive every channel.
  if (!groups.length) throw new Error("no project groups read from Keycloak")
  if (lab && !lab.memberIds.length)
    throw new Error("no lab members read from Keycloak")

  const subs = [
    ...new Set([
      ...groups.flatMap((g) => g.memberIds),
      ...folderGroups.flatMap((g) => g.memberIds),
      ...(lab?.memberIds ?? []),
    ]),
  ]
  const accounts = subs.length
    ? await db
        .select({ sub: account.accountId, userId: account.userId })
        .from(account)
        .where(
          and(
            eq(account.providerId, "keycloak"),
            inArray(account.accountId, subs)
          )
        )
    : []
  const userOf = new Map(accounts.map((a) => [a.sub, a.userId]))

  const changed = await db.transaction(async (tx) => {
    const [{ locked }] = await tx
      .execute<{ locked: boolean }>(
        sql`select pg_try_advisory_xact_lock(${LOCK}) as locked`
      )
      .then((r) => r.rows)
    // Another process is syncing right now: its run covers this one.
    if (!locked) return false

    const channels = await tx
      .select()
      .from(chatChannels)
      .where(
        or(
          isNotNull(chatChannels.keycloakGroupId),
          isNotNull(chatChannels.groupSlug)
        )
      )
    const byId = new Map(
      channels.flatMap((c) =>
        c.keycloakGroupId ? [[c.keycloakGroupId, c]] : []
      )
    )
    const bySlug = new Map(
      channels.flatMap((c) => (c.groupSlug ? [[c.groupSlug, c]] : []))
    )
    const seen = new Set<string>()

    // The cloud's project folders, on the same read. A group gone with too
    // many others at once archives nothing, as for channels below.
    const vanished = new Set(
      channels.flatMap((c) =>
        c.keycloakGroupId &&
        c.keycloakGroupId !== WINLAB_KEY &&
        !c.archivedAt &&
        !groups.some((g) => g.id === c.keycloakGroupId)
          ? [c.keycloakGroupId]
          : []
      )
    )
    const folders = await syncProjectSpaces(
      tx,
      folderGroups,
      userOf,
      vanished.size <= MAX_ARCHIVED_PER_RUN
    )
    result.folders = folders.result

    for (const group of groups) {
      const name = channelNameOf(group)
      // Someone archived the project: its channel stays archived, its
      // people as they were, until the project comes back.
      const kept = byId.get(group.id)
      if (folders.held.has(group.id) && kept) {
        if (!kept.archivedAt)
          await tx
            .update(chatChannels)
            .set({ archivedAt: new Date() })
            .where(eq(chatChannels.id, kept.id))
        seen.add(kept.id)
        continue
      }
      // A channel the inbox opened for this slug before the sync knew the
      // group (no Keycloak id yet) is adopted, not duplicated.
      const adoptable = bySlug.get(group.name)
      let channel =
        byId.get(group.id) ??
        (adoptable && !adoptable.keycloakGroupId ? adoptable : undefined)
      if (!channel) {
        ;[channel] = await tx
          .insert(chatChannels)
          .values({
            kind: "private",
            name,
            groupSlug: group.name,
            keycloakGroupId: group.id,
          })
          .returning()
        result.created++
      } else {
        const holder = bySlug.get(group.name)
        if (holder && holder.id !== channel.id) {
          // The new slug is taken by another channel (the inbox opened one
          // under it after the rename, before this run): keep both and say
          // so, rather than guess which history wins.
          emitErrorLog(new Error("project channel slug taken"), {
            "chat.channel_id": channel.id,
            "chat.other_channel_id": holder.id,
          })
          seen.add(channel.id)
          continue
        }
        const renamed =
          channel.groupSlug !== group.name || channel.name !== name
        if (renamed || !channel.keycloakGroupId || channel.archivedAt) {
          await tx
            .update(chatChannels)
            .set({
              name,
              groupSlug: group.name,
              keycloakGroupId: group.id,
              // A group back in Keycloak brings its channel back.
              archivedAt: null,
            })
            .where(eq(chatChannels.id, channel.id))
          if (renamed && channel.keycloakGroupId) result.renamed++
          if (channel.archivedAt) result.restored++
        }
      }
      seen.add(channel.id)

      const wanted = new Set(
        group.memberIds.flatMap((sub) => {
          const id = userOf.get(sub)
          return id ? [id] : []
        })
      )
      await followMembers(tx, channel, wanted, result)
    }

    if (lab) {
      const winlab = await syncWinlab(
        tx,
        channels.find((c) => c.keycloakGroupId === WINLAB_KEY),
        new Set(lab.memberIds.flatMap((sub) => userOf.get(sub) ?? [])),
        result
      )
      seen.add(winlab)
    }

    // Groups gone from Keycloak: archive their channels. WinLab is never
    // archived: a run without the lab read leaves it as it is.
    const gone = channels.filter(
      (c) =>
        c.keycloakGroupId &&
        c.keycloakGroupId !== WINLAB_KEY &&
        !c.archivedAt &&
        !seen.has(c.id)
    )
    if (gone.length > MAX_ARCHIVED_PER_RUN) {
      result.archiveSkipped = gone.length
      emitErrorLog(new Error("too many project groups vanished at once"), {
        "chat.vanished": gone.length,
      })
    } else if (gone.length) {
      await tx
        .update(chatChannels)
        .set({ archivedAt: new Date() })
        .where(
          inArray(
            chatChannels.id,
            gone.map((c) => c.id)
          )
        )
      result.archived = gone.length
    }
    return true
  })

  const touched =
    result.created +
    result.renamed +
    result.archived +
    result.restored +
    result.added +
    result.removed +
    result.agentsRemoved +
    result.moved +
    Object.values(result.folders).reduce((a, b) => a + b, 0)
  if (changed && touched) await announceChange("sync_project_channels")
  return result
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

/**
 * Brings one synced channel's people in step with wanted (portal user ids):
 * adds the missing, removes the rest with their inbox follows of its
 * threads, and removes agents whose owner is no longer in it.
 */
async function followMembers(
  tx: Tx,
  channel: { id: string; lastSeq: number },
  wanted: Set<string>,
  result: SyncResult,
  mayRemove = true
) {
  const present = await tx
    .select({ userId: chatMembers.userId, agentId: chatMembers.agentId })
    .from(chatMembers)
    .where(eq(chatMembers.channelId, channel.id))
  const users = new Set(present.flatMap((p) => (p.userId ? [p.userId] : [])))

  const join = [...wanted].filter((id) => !users.has(id))
  if (join.length) {
    // Read from now on: an added member starts with nothing unread.
    await tx
      .insert(chatMembers)
      .values(
        join.map((userId) => ({
          channelId: channel.id,
          userId,
          lastReadSeq: channel.lastSeq,
        }))
      )
      .onConflictDoNothing()
    result.added += join.length
  }

  const leave = mayRemove ? [...users].filter((id) => !wanted.has(id)) : []
  if (leave.length) {
    await tx
      .delete(chatMembers)
      .where(
        and(
          eq(chatMembers.channelId, channel.id),
          inArray(chatMembers.userId, leave)
        )
      )
    // Their inbox copies of this channel's threads go too: someone who
    // left the group no longer reads it, there or anywhere.
    await tx
      .delete(chatThreadFollows)
      .where(
        and(
          inArray(chatThreadFollows.userId, leave),
          inArray(
            chatThreadFollows.threadRootId,
            tx
              .select({ id: chatMessages.id })
              .from(chatMessages)
              .where(eq(chatMessages.channelId, channel.id))
          )
        )
      )
    result.removed += leave.length
  }

  // Agents are not group members: one stays while its owner is in the
  // group, and leaves with them.
  const agentIds = present.flatMap((p) => (p.agentId ? [p.agentId] : []))
  if (agentIds.length) {
    const orphans = await tx
      .select({ id: agents.id })
      .from(agents)
      .where(
        and(
          inArray(agents.id, agentIds),
          wanted.size ? notInArray(agents.ownerId, [...wanted]) : sql`true`
        )
      )
    if (orphans.length) {
      await tx.delete(chatMembers).where(
        and(
          eq(chatMembers.channelId, channel.id),
          inArray(
            chatMembers.agentId,
            orphans.map((o) => o.id)
          )
        )
      )
      result.agentsRemoved += orphans.length
    }
  }
}

/**
 * The WinLab channel: created on the first run, with every announcement
 * that is not a message yet moved in first (in date order, as their
 * authors, no event, no mail), so members added after it start with
 * nothing unread. Returns its id.
 */
async function syncWinlab(
  tx: Tx,
  found: typeof chatChannels.$inferSelect | undefined,
  wanted: Set<string>,
  result: SyncResult
) {
  let channel = found
  if (!channel) {
    ;[channel] = await tx
      .insert(chatChannels)
      .values({
        kind: "private",
        name: WINLAB_NAME,
        keycloakGroupId: WINLAB_KEY,
      })
      .returning()
    result.created++
  } else if (channel.archivedAt || channel.name !== WINLAB_NAME) {
    await tx
      .update(chatChannels)
      .set({ name: WINLAB_NAME, archivedAt: null })
      .where(eq(chatChannels.id, channel.id))
  }

  const legacy = await tx
    .select()
    .from(announcements)
    .where(isNull(announcements.messageId))
    .orderBy(asc(announcements.createdAt))
  let lastSeq = channel.lastSeq
  for (const post of legacy) {
    const [message] = await tx
      .insert(chatMessages)
      .values({
        channelId: channel.id,
        seq: ++lastSeq,
        threadTitle: post.title,
        authorUserId: post.authorId,
        origin: "human",
        body: post.content,
        // Copied in SQL: a JS Date would drop the microseconds.
        createdAt: sql`(select created_at from ${announcements} where id = ${post.id})`,
        editedAt: sql`(select nullif(updated_at, created_at) from ${announcements} where id = ${post.id})`,
      })
      .returning({ id: chatMessages.id })
    await tx
      .update(announcements)
      .set({ messageId: message.id })
      .where(eq(announcements.id, post.id))
  }
  if (legacy.length) {
    await tx
      .update(chatChannels)
      .set({ lastSeq })
      .where(eq(chatChannels.id, channel.id))
    // Old news: nobody already in the channel gets it as new messages.
    await tx
      .update(chatMembers)
      .set({ lastReadSeq: lastSeq })
      .where(eq(chatMembers.channelId, channel.id))
    result.moved += legacy.length
  }

  const people = await tx
    .select({ id: chatMembers.userId })
    .from(chatMembers)
    .where(
      and(eq(chatMembers.channelId, channel.id), isNotNull(chatMembers.userId))
    )
  const mayRemove = wanted.size >= people.length * MIN_KEPT_SHARE
  if (!mayRemove) {
    result.removeSkipped = people.length - wanted.size
    emitErrorLog(new Error("too few lab members read for WinLab"), {
      "chat.wanted": wanted.size,
      "chat.present": people.length,
    })
  }
  await followMembers(
    tx,
    { id: channel.id, lastSeq },
    wanted,
    result,
    mayRemove
  )
  return channel.id
}

/** One run: read the groups (cached) and sync, in a span with the counts. */
export async function runProjectChannelSync() {
  return traced("chat.sync_project_channels", {}, async () => {
    const [groups, directory, system] = await Promise.all([
      projectGroups(),
      labDirectory(),
      systemAccountIds(),
    ])
    // Current members who are people: not alumni, and not the accounts
    // Keycloak marks as not people (/system: test and shared accounts).
    const lab = {
      memberIds: [...directory].flatMap(([sub, member]) =>
        member.status === "alumni" || system.has(sub) ? [] : [sub]
      ),
    }
    const people = groups.map((group) => ({
      ...group,
      memberIds: group.memberIds.filter((sub) => !system.has(sub)),
    }))
    const result = await syncProjectChannels(people, lab, groups)
    const { folders, ...channels } = result
    setSpanAttributes({
      ...Object.fromEntries(
        Object.entries(channels).map(([key, value]) => [`chat.${key}`, value])
      ),
      ...Object.fromEntries(
        Object.entries(folders).map(([key, value]) => [`cloud.${key}`, value])
      ),
    })
    return result
  })
}

export function startProjectChannelSync() {
  // A slow Keycloak can make one run outlast the interval: skip, never stack.
  let running = false
  const run = () => {
    if (running) return
    running = true
    void runProjectChannelSync()
      .catch((error) => emitErrorLog(error, { job: "project_channels" }))
      .finally(() => (running = false))
  }
  setInterval(run, SYNC_EVERY_MS).unref()
  run()
}
