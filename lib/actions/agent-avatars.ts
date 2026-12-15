import { eq } from "drizzle-orm"
import { z } from "zod"

import { manageable } from "@/lib/actions/agents"
import { type Actor, defineAction, Refusal } from "@/lib/actions/define"
import { AVATAR_MAX_BYTES, avatarImages } from "@/lib/avatar"
import { db } from "@/lib/db"
import { agentAvatars } from "@/lib/db/schema"

// Agents' pictures (issue 544): the owner sets their agent's, and an agent
// its own with its key. Every signed-in member sees them, portal admins can
// take one down.

const agentId = z.uuid("找不到這個 agent")

/** The agent whose picture the actor may change. An agent account changes
 * only its own, never another agent of the same owner. */
async function target(actor: Actor, id?: string, { admin = false } = {}) {
  if (actor.agent === "account") {
    if (!actor.agentId || (id && id !== actor.agentId))
      throw new Refusal("agent 只能改自己的頭像")
    return actor.agentId
  }
  if (!id) throw new Refusal("要給 agent_id")
  return (await manageable(actor, id, { admin })).id
}

const whose =
  "agent_id from list_my_agents; an agent using its own key leaves it out and changes its own"

export const setAgentAvatar = defineAction({
  name: "set_agent_avatar",
  title: "設定 agent 頭像",
  description: `Sets an agent's avatar from base64 png, jpg or webp (up to 5 MB): ${whose}. The portal crops it to a centred square and stores it again as WebP without EXIF; every signed-in lab member sees it wherever the agent appears in chat.`,
  kind: "mutation",
  input: z.object({
    agent_id: agentId.optional(),
    base64: z
      .base64("檔案要是 base64")
      .max(Math.ceil((AVATAR_MAX_BYTES * 4) / 3) + 4, "圖片超過 5 MB"),
  }),
  run: async (actor, input) => {
    const id = await target(actor, input.agent_id)
    const { small, large } = await avatarImages(
      Buffer.from(input.base64, "base64")
    )
    const version = crypto.randomUUID()
    await db
      .insert(agentAvatars)
      .values({ agentId: id, small, large, version })
      .onConflictDoUpdate({
        target: agentAvatars.agentId,
        set: { small, large, version, updatedAt: new Date() },
      })
    return { agent_id: id, version }
  },
})

export const removeAgentAvatar = defineAction({
  name: "remove_agent_avatar",
  title: "移除 agent 頭像",
  description: `Removes an agent's avatar; its initial shows instead: ${whose}. A portal admin may remove anyone's agent's.`,
  kind: "mutation",
  idempotent: true,
  input: z.object({ agent_id: agentId.optional() }),
  run: async (actor, input) => {
    const id = await target(actor, input.agent_id, { admin: true })
    const removed = await db
      .delete(agentAvatars)
      .where(eq(agentAvatars.agentId, id))
      .returning({ id: agentAvatars.agentId })
    return { removed: removed.length > 0 }
  },
})

export const getAgentAvatar = defineAction({
  name: "get_agent_avatar",
  title: "agent 頭像",
  description:
    "One agent's avatar (agent_id from list_agents) as base64 WebP (size small 96px or large 256px) with its version, or null when it has none. Any signed-in member may look.",
  kind: "query",
  input: z.object({
    agent_id: agentId,
    size: z.enum(["small", "large"]).default("small"),
  }),
  run: async (_actor, input) => {
    const [row] = await db
      .select({
        image: input.size === "large" ? agentAvatars.large : agentAvatars.small,
        version: agentAvatars.version,
      })
      .from(agentAvatars)
      .where(eq(agentAvatars.agentId, input.agent_id))
    return row
      ? {
          contentType: "image/webp",
          version: row.version,
          base64: row.image.toString("base64"),
        }
      : null
  },
})
