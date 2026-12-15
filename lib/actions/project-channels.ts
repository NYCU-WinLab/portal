import { and, eq, inArray, isNotNull, notInArray, or, sql } from "drizzle-orm"

import { announceChange } from "@/lib/actions/changes"
import { db } from "@/lib/db"
import {
  account,
  agents,
  chatChannels,
  chatMembers,
  chatMessages,
  chatThreadFollows,
} from "@/lib/db/schema"
import { type ProjectGroup, projectGroups } from "@/lib/keycloak"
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
}

/**
 * Brings the project channels in step with the groups given (all of
 * /winlab-projects, from projectGroups). Group members are matched to
 * portal accounts by their Keycloak id; someone who never signed in to the
 * portal has no account yet and joins on the first run after they do.
 */
export async function syncProjectChannels(
  groups: ProjectGroup[]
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
  }
  // An empty list is a bad read (the root group is never emptied): change
  // nothing rather than archive every channel.
  if (!groups.length) throw new Error("no project groups read from Keycloak")

  const subs = [...new Set(groups.flatMap((g) => g.memberIds))]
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

    for (const group of groups) {
      const name = channelNameOf(group)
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
      const present = await tx
        .select({ userId: chatMembers.userId, agentId: chatMembers.agentId })
        .from(chatMembers)
        .where(eq(chatMembers.channelId, channel.id))
      const users = new Set(
        present.flatMap((p) => (p.userId ? [p.userId] : []))
      )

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

      const leave = [...users].filter((id) => !wanted.has(id))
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

    // Groups gone from Keycloak: archive their channels.
    const gone = channels.filter(
      (c) => c.keycloakGroupId && !c.archivedAt && !seen.has(c.id)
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
    result.agentsRemoved
  if (changed && touched) await announceChange("sync_project_channels")
  return result
}

/** One run: read the groups (cached) and sync, in a span with the counts. */
export async function runProjectChannelSync() {
  return traced("chat.sync_project_channels", {}, async () => {
    const result = await syncProjectChannels(await projectGroups())
    setSpanAttributes(
      Object.fromEntries(
        Object.entries(result).map(([key, value]) => [`chat.${key}`, value])
      )
    )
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
