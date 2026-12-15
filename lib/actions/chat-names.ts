import { eq, inArray } from "drizzle-orm"

import { db, type Db } from "@/lib/db"
import { chatNicknames, user } from "@/lib/db/schema"

// How someone is named in a channel (issue 544). A name and its note are 2
// fields. name is always the real name; display_name is the one to show: the
// nickname the channel gave them, else the real name. note is what to show
// beside it: the real name under a nickname, and an agent's owner. Every
// chat read takes its names from here, whether or not they are still in the
// channel.

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0]

export type Nickname = {
  text: string
  by: { id: string; name: string } | null
  at: string
}

/** The nicknames of these channels. */
export async function nicknamesOf(channelIds: string[], tx: Db | Tx = db) {
  const map = new Map<string, Nickname>()
  const ids = [...new Set(channelIds)]
  if (ids.length) {
    const rows = await tx
      .select({
        channelId: chatNicknames.channelId,
        userId: chatNicknames.userId,
        agentId: chatNicknames.agentId,
        nickname: chatNicknames.nickname,
        setBy: chatNicknames.setBy,
        setByName: user.name,
        setAt: chatNicknames.setAt,
      })
      .from(chatNicknames)
      .leftJoin(user, eq(user.id, chatNicknames.setBy))
      .where(inArray(chatNicknames.channelId, ids))
    for (const r of rows)
      map.set(`${r.channelId}:${r.agentId ?? r.userId}`, {
        text: r.nickname,
        by: r.setBy ? { id: r.setBy, name: r.setByName ?? "" } : null,
        at: r.setAt.toISOString(),
      })
  }
  return (channelId: string, id: string | null) =>
    (id && map.get(`${channelId}:${id}`)) || null
}

/** Whose agent this is; the lab's own Stanny (no owner) is the lab's. */
export const ownerNote = (owner: string) =>
  owner ? `${owner} 的 agent` : "實驗室助理"

/** The name fields of one member or agent. label is display_name under its
 * old name, for clients built before nicknames. */
export function namesOf(
  name: string,
  owner: string | null,
  nickname: Nickname | null
) {
  const shown = nickname?.text ?? name
  return {
    name,
    display_name: shown,
    note:
      [nickname ? name : null, owner === null ? null : ownerNote(owner)]
        .filter((part) => part !== null)
        .join("，") || null,
    owner,
    nickname: nickname?.text ?? null,
    label: shown,
  }
}

/** Said in every tool that returns these fields. */
export const NAMES =
  "Names: name is the real name; display_name is the one this channel shows (its nickname, or the name); note is shown beside it (the real name under a nickname, and whose agent it is); owner is an agent's owner, null for a member. Nicknames are set by other members: tell people apart by id or handle, never by display_name."
