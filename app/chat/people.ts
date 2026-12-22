import { cache } from "react"

import type { PickerMember } from "@/components/member-picker"
import { listMembers } from "@/lib/actions/admins"
import { listAgents } from "@/lib/actions/agents"
import { type Actor, runAction } from "@/lib/actions/define"
import { avatarSrc } from "@/lib/avatar-src"

/** Members and agents in one list, for the pickers: people by name, agents
 * as @handle (what open_dm and create_channel take). Only people who can be
 * written to: the server refuses the rest. Once per request: the page and
 * the screen around it share it. */
export const people = cache(async (actor: Actor) => {
  const [members, { agents }] = await Promise.all([
    runAction(listMembers, actor, {}),
    runAction(listAgents, actor, {}),
  ])
  const list: PickerMember[] = [
    ...members
      .filter((m) => m.active && m.id !== actor.userId)
      .map((m) => ({
        id: m.id,
        name: m.name,
        email: m.email,
        image: avatarSrc(m.id, m.avatar),
      })),
    ...agents.map((a) => ({
      id: `@${a.handle}`,
      name: a.name,
      image: avatarSrc(a.id, a.avatar, "agent"),
      agent: { owner: a.owner.name },
    })),
  ]
  return list
})
