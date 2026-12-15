import { and, eq, isNotNull, sql } from "drizzle-orm"
import { z } from "zod"

import {
  channelId,
  guardChat,
  originOf,
  partiesOf,
  refuseBlockedDm,
  requireActive,
  requireMember,
  requirePerson,
  whoOf,
} from "@/lib/actions/chat"
import { NAMES, namesOf, nicknamesOf } from "@/lib/actions/chat-names"
import { type Actor, defineAction, Refusal } from "@/lib/actions/define"
import { queueChatEvents } from "@/lib/actions/inbox-events"
import { db } from "@/lib/db"
import {
  agents,
  chatChannels,
  chatMembers,
  chatMessages,
  chatNicknames,
  user,
} from "@/lib/db/schema"
import { cleanNickname, nameKey, NICKNAME_MAX } from "@/lib/chat/nickname"

// Nicknames (issue 544): anyone in a channel may give anyone in it another
// name there, themselves and agents included. It holds in that channel only
// and never touches the member's profile or Keycloak. The real name stays in
// the note beside it, which is what keeps a nickname from passing for
// someone else: the checks below only see who is in the channel today.

/** Everyone in the channel, with every name they go by. */
async function party(channel: string) {
  const rows = await db
    .select({
      userId: chatMembers.userId,
      agentId: chatMembers.agentId,
      userName: user.name,
      username: user.username,
      agentName: agents.name,
      agentHandle: agents.handle,
      owner: sql<
        string | null
      >`(select u.name from ${user} u where u.id = ${agents.ownerId})`,
    })
    .from(chatMembers)
    .leftJoin(user, eq(user.id, chatMembers.userId))
    .leftJoin(agents, eq(agents.id, chatMembers.agentId))
    .where(eq(chatMembers.channelId, channel))
  const nickname = await nicknamesOf([channel])
  return rows.map((r) => {
    const id = (r.agentId ?? r.userId)!
    return {
      kind: r.agentId ? ("agent" as const) : ("member" as const),
      id,
      name: (r.agentId ? r.agentName : r.userName) ?? "",
      handle: r.agentId ? r.agentHandle : r.username,
      owner: r.agentId ? (r.owner ?? "") : null,
      nickname: nickname(channel, id),
    }
  })
}

type Party = Awaited<ReturnType<typeof party>>[number]

/** The one in the channel called this: by id or @handle, else by name. */
function pick(all: Party[], given: string) {
  const key = nameKey(given.replace(/^@/, ""))
  const exact = all.filter(
    (p) => p.id === given || (p.handle && nameKey(p.handle) === key)
  )
  const found = exact.length
    ? exact
    : all.filter((p) =>
        [p.name, p.nickname?.text ?? ""].some((n) => n && nameKey(n) === key)
      )
  if (!found.length) throw new Refusal("這個頻道裡沒有這個人")
  if (found.length > 1)
    throw new Refusal("這個頻道裡有 2 個以上的人叫這個名字，請給 id")
  return found[0]
}

/** Refuses a nickname that is another's name here, or would pass an agent
 * off as its owner. */
function refuseTaken(all: Party[], target: Party, wanted: string) {
  const key = nameKey(wanted)
  if (target.owner !== null && nameKey(target.owner) === key)
    throw new Refusal("agent 不能用主人的名字")
  for (const p of all)
    if (
      p.id !== target.id &&
      [p.name, p.handle ?? "", p.nickname?.text ?? ""].some(
        (n) => n && nameKey(n) === key
      )
    )
      throw new Refusal("這個頻道裡已經有人叫這個名字")
}

export const setChannelNickname = defineAction({
  name: "set_channel_nickname",
  title: "在頻道改名字",
  description: `Gives a member or an agent in a channel another name there (nickname, up to ${NICKNAME_MAX} characters), or takes it away (nickname null: the real name shows again). Anyone in the channel may, for anyone in it, themselves included; in a direct message both sides may. It holds in this channel only and changes no profile. member is an id from get_channel, a handle (@kilo), or a name in the channel. A nickname may not be another's name, handle or nickname in the channel, nor an agent's owner's name. Everyone in the channel sees a line saying who changed what, so confirm it with the member first. An agent account cannot rename anyone. Returns the name fields. ${NAMES}`,
  kind: "mutation",
  idempotent: true,
  live: true,
  input: z.object({
    channel_id: channelId,
    member: z.string().trim().min(1).max(100),
    nickname: z.string().max(200).nullable(),
  }),
  run: async (actor: Actor, input) => {
    requirePerson(actor)
    await requireActive(actor)
    const { channel } = await requireMember(actor, input.channel_id)
    if (channel.archivedAt) throw new Refusal("頻道已封存")
    if (channel.kind === "dm") await refuseBlockedDm(actor, channel.id)
    const all = await party(channel.id)
    const target = pick(all, input.member)
    const text = input.nickname === null ? "" : cleanNickname(input.nickname)
    if (input.nickname !== null && !nameKey(text))
      throw new Refusal("請填名字，或清掉改回原名")
    if ([...text].length > NICKNAME_MAX)
      throw new Refusal(`名字最多 ${NICKNAME_MAX} 字`)
    // Back to the real name is no nickname at all.
    const wanted = text && text !== target.name ? text : null
    if (wanted) refuseTaken(all, target, wanted)
    const result = (nickname: Party["nickname"]) => ({
      channel_id: channel.id,
      kind: target.kind,
      id: target.id,
      handle: target.handle,
      ...namesOf(target.name, target.owner, nickname),
    })
    if ((target.nickname?.text ?? null) === wanted)
      return { ...result(target.nickname), changed: false }

    const who = whoOf(actor)
    const mine =
      target.kind === "agent"
        ? eq(chatNicknames.agentId, target.id)
        : eq(chatNicknames.userId, target.id)
    const nickname = await db.transaction(async (tx) => {
      await guardChat(tx, actor, who)
      // Raising last_seq locks the channel, so 2 changes at once run in
      // turn and the second sees the first.
      const [{ seq }] = await tx
        .update(chatChannels)
        .set({ lastSeq: sql`${chatChannels.lastSeq} + 1` })
        .where(eq(chatChannels.id, channel.id))
        .returning({ seq: chatChannels.lastSeq })
      await tx
        .delete(chatNicknames)
        .where(and(eq(chatNicknames.channelId, channel.id), mine))
      if (wanted) {
        // Someone who left keeps a nickname on what they wrote, until
        // someone here takes the name.
        await tx.delete(chatNicknames).where(
          and(
            eq(chatNicknames.channelId, channel.id),
            eq(chatNicknames.nicknameKey, nameKey(wanted)),
            sql`not exists (select 1 from ${chatMembers} m
              where m.channel_id = ${chatNicknames.channelId}
                and (m.user_id = ${chatNicknames.userId} or m.agent_id = ${chatNicknames.agentId}))`
          )
        )
        const [row] = await tx
          .insert(chatNicknames)
          .values({
            channelId: channel.id,
            userId: target.kind === "member" ? target.id : null,
            agentId: target.kind === "agent" ? target.id : null,
            nickname: wanted,
            nicknameKey: nameKey(wanted),
            setBy: actor.userId,
          })
          .onConflictDoNothing()
          .returning({ id: chatNicknames.id })
        if (!row) throw new Refusal("這個頻道裡已經有人叫這個名字")
      }
      const me = all.find((p) => p.id === actor.userId)
      const by = me?.nickname?.text ?? me?.name ?? ""
      const before = target.nickname?.text ?? target.name
      const whose = target.id === actor.userId ? "自己" : ` ${before} `
      const { origin, client } = originOf(actor)
      const [line] = await tx
        .insert(chatMessages)
        .values({
          channelId: channel.id,
          seq,
          authorUserId: actor.userId,
          origin,
          client,
          system: "nickname",
          body: wanted
            ? `${by} 把${whose}的名字改成 ${wanted}`
            : `${by} 把${whose}的名字改回 ${target.name}`,
        })
        .returning({ id: chatMessages.id })
      // The change's author has seen it: their mark moves only when they
      // had read everything before it.
      await tx
        .update(chatMembers)
        .set({ lastReadSeq: seq })
        .where(
          and(
            eq(chatMembers.channelId, channel.id),
            eq(chatMembers.userId, actor.userId),
            isNotNull(chatMembers.userId),
            eq(chatMembers.lastReadSeq, seq - 1)
          )
        )
      await queueChatEvents(
        tx,
        "chat.channel.updated",
        { channelId: channel.id, messageId: line.id },
        await partiesOf(tx, channel.id)
      )
      return (await nicknamesOf([channel.id], tx))(channel.id, target.id)
    })
    return { ...result(nickname), changed: true }
  },
})
