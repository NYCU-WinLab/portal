import { listMembers } from "@/lib/actions/admins"
import { isAdmin } from "@/lib/actions/authz"
import { type Actor, runAction } from "@/lib/actions/define"

// The members the editor offers for a person page, by the rule
// save_wiki_page holds: a member binds or unbinds only themselves, a
// portal admin anyone. A page bound to someone else is locked.
export async function bindableMembers(actor: Actor, bound: string | null) {
  const [members, admin] = await Promise.all([
    runAction(listMembers, actor, {}),
    isAdmin(actor, "portal"),
  ])
  if (admin) return { members, locked: false }
  return {
    members: members.filter((m) => m.id === actor.userId || m.id === bound),
    locked: bound !== null && bound !== actor.userId,
  }
}
