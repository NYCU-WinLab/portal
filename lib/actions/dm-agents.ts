// A direct message between members also holds each member's primary agent
// (issue 515, Loki: 「私訊裡面會有雙方跟雙方的agent」). The agent is a visible
// participant: it reads the conversation and may post as itself. Adding or
// removing it never posts or notifies anyone.
import { and, eq, inArray, sql } from "drizzle-orm"

import { type Db } from "@/lib/db"
import { agents, chatChannels, chatMembers } from "@/lib/db/chat"

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0]

/** The primary agents of these members, enabled or not. */
export async function primaryAgentsOf(tx: Db | Tx, userIds: string[]) {
  if (!userIds.length) return []
  const rows = await tx
    .select({ id: agents.id })
    .from(agents)
    .where(and(inArray(agents.ownerId, userIds), eq(agents.isPrimary, true)))
  return rows.map((r) => r.id)
}

/** Direct messages the owner is in. */
const ownerDms = (ownerId: string) => sql`(
  select m.channel_id from ${chatMembers} m
  join ${chatChannels} c on c.id = m.channel_id
  where c.kind = 'dm' and m.user_id = ${ownerId})`

/** Puts the agent in every direct message its owner is in, with what is there
 * already counted as read. */
export async function joinOwnerDms(
  tx: Db | Tx,
  agentId: string,
  ownerId: string
) {
  await tx.execute(sql`
    insert into ${chatMembers} (channel_id, agent_id, last_read_seq)
    select id, ${agentId}::uuid, last_seq from ${chatChannels}
    where id in ${ownerDms(ownerId)}
    on conflict do nothing`)
}

/** Takes the agent out of the direct messages its owner is in; a direct
 * message opened with the agent itself stays. */
export async function leaveOwnerDms(
  tx: Db | Tx,
  agentId: string,
  ownerId: string
) {
  await tx
    .delete(chatMembers)
    .where(
      and(
        eq(chatMembers.agentId, agentId),
        sql`${chatMembers.channelId} in ${ownerDms(ownerId)}`
      )
    )
}
