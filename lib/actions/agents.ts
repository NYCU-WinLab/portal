import { createHash, randomBytes } from "node:crypto"

import { and, asc, count, eq, isNull, sql } from "drizzle-orm"
import { z } from "zod"

import { isAdmin } from "@/lib/actions/authz"
import { type Actor, defineAction, Refusal } from "@/lib/actions/define"
import { isLabMember } from "@/lib/auth/member"
import { db } from "@/lib/db"
import { agentKeys, agents, user } from "@/lib/db/schema"

// Agent accounts (issue 497): an agent belongs to one member, has a handle
// others @mention in chat and signs in with an agent key the owner issues.
// It acts as itself in the channels it was added to, with at most its
// owner's member rights and never admin rights (AGENT_ACTIONS in
// lib/actions/define.ts); it never sees its owner's direct messages.

const PREFIX = "wag_"
const TOKEN = /^wag_[A-Za-z0-9_-]{43}$/
const MAX_AGENTS = 5
const MAX_KEYS = 5

const hash = (token: string) => createHash("sha256").update(token).digest("hex")

const handle = z
  .string()
  .trim()
  .toLowerCase()
  .regex(
    /^[a-z][a-z0-9_-]{1,31}$/,
    "handle 用 2 到 32 個小寫英數、- 或 _,開頭是字母"
  )
const name = z.string().trim().min(1, "請填名稱").max(60, "名稱最多 60 字")
const agentId = z.uuid("找不到這個 agent")

/** The agent, when the actor owns it or (admin) may manage anyone's. */
async function manageable(actor: Actor, id: string, { admin = false } = {}) {
  const [row] = await db.select().from(agents).where(eq(agents.id, id))
  if (!row) throw new Refusal("找不到這個 agent")
  if (row.ownerId === actor.userId) return row
  if (admin && (await isAdmin(actor, "portal"))) return row
  throw new Refusal("找不到這個 agent")
}

const shown = (row: typeof agents.$inferSelect, owner: string) => ({
  id: row.id,
  handle: row.handle,
  name: row.name,
  owner: { id: row.ownerId, name: owner },
  label: `${row.name}(${owner} 的 agent)`,
  disabled: row.disabledAt !== null,
  created_at: row.createdAt.toISOString(),
})

async function ownerName(id: string) {
  const [row] = await db
    .select({ name: user.name })
    .from(user)
    .where(eq(user.id, id))
  return row?.name ?? ""
}

export const createAgent = defineAction({
  name: "create_agent",
  title: "建立 agent",
  description: `Makes an agent account for the signed-in member: a handle (unique, lowercase, others @mention it in chat) and a display name. It is shown as "<name>(<owner> 的 agent)". It acts only with an agent key (create_agent_key), only in the chat channels it is added to, never with the member's admin rights and never in the member's direct messages. At most ${MAX_AGENTS} per member.`,
  kind: "mutation",
  additive: true,
  input: z.object({ handle, name }),
  run: async (actor, input) => {
    if (!(await isLabMember(actor.userId)))
      throw new Refusal("只有實驗室成員能建 agent")
    const [taken] = await db
      .select({ id: user.id })
      .from(user)
      .where(sql`lower(${user.username}) = ${input.handle}`)
      .limit(1)
    if (taken) throw new Refusal(`@${input.handle} 是成員的帳號，換一個`)
    return db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext('agents'), hashtext(${actor.userId}))`
      )
      const [{ n }] = await tx
        .select({ n: count() })
        .from(agents)
        .where(eq(agents.ownerId, actor.userId))
      if (n >= MAX_AGENTS) throw new Refusal(`每人最多 ${MAX_AGENTS} 個 agent`)
      const [row] = await tx
        .insert(agents)
        .values({
          ownerId: actor.userId,
          handle: input.handle,
          name: input.name,
        })
        .onConflictDoNothing()
        .returning()
      if (!row) throw new Refusal(`@${input.handle} 已經有人用了`)
      return shown(row, await ownerName(actor.userId))
    })
  },
})

export const updateAgent = defineAction({
  name: "update_agent",
  title: "改 agent",
  description:
    "Renames one of the signed-in member's agents (agent_id from list_my_agents). The handle stays.",
  kind: "mutation",
  idempotent: true,
  input: z.object({ agent_id: agentId, name }),
  run: async (actor, input) => {
    await manageable(actor, input.agent_id)
    const [row] = await db
      .update(agents)
      .set({ name: input.name })
      .where(eq(agents.id, input.agent_id))
      .returning()
    return shown(row, await ownerName(row.ownerId))
  },
})

export const disableAgent = defineAction({
  name: "disable_agent",
  title: "停用 agent",
  description:
    "Stops an agent (disabled true) or lets it act again (disabled false). Its keys stop working while it is disabled. The owner may, and a portal admin may stop anyone's agent. An agent is also stopped when its owner leaves the lab.",
  kind: "mutation",
  idempotent: true,
  input: z.object({
    agent_id: agentId,
    disabled: z.boolean().default(true),
  }),
  run: async (actor, input) => {
    const agent = await manageable(actor, input.agent_id, { admin: true })
    if (!input.disabled && !(await isLabMember(agent.ownerId)))
      throw new Refusal("主人已不是實驗室成員，不能再啟用")
    const [row] = await db
      .update(agents)
      .set({
        disabledAt: input.disabled ? (agent.disabledAt ?? new Date()) : null,
      })
      .where(eq(agents.id, input.agent_id))
      .returning()
    return shown(row, await ownerName(row.ownerId))
  },
})

export const listMyAgents = defineAction({
  name: "list_my_agents",
  title: "我的 agent",
  description:
    "The signed-in member's agents, each with its active keys (id, name, the first characters, when made and last used; never the key itself).",
  kind: "query",
  input: z.object({}),
  run: async (actor) => {
    const [rows, keys, owner] = await Promise.all([
      db
        .select()
        .from(agents)
        .where(eq(agents.ownerId, actor.userId))
        .orderBy(asc(agents.createdAt)),
      db
        .select({
          id: agentKeys.id,
          agentId: agentKeys.agentId,
          name: agentKeys.name,
          prefix: agentKeys.prefix,
          createdAt: agentKeys.createdAt,
          lastUsedAt: agentKeys.lastUsedAt,
        })
        .from(agentKeys)
        .innerJoin(agents, eq(agents.id, agentKeys.agentId))
        .where(
          and(eq(agents.ownerId, actor.userId), isNull(agentKeys.revokedAt))
        )
        .orderBy(asc(agentKeys.createdAt)),
      ownerName(actor.userId),
    ])
    return {
      agents: rows.map((row) => ({
        ...shown(row, owner),
        keys: keys
          .filter((k) => k.agentId === row.id)
          .map((k) => ({
            id: k.id,
            name: k.name,
            prefix: k.prefix,
            created_at: k.createdAt.toISOString(),
            last_used_at: k.lastUsedAt?.toISOString() ?? null,
          })),
      })),
    }
  },
})

export const listAgents = defineAction({
  name: "list_agents",
  title: "所有 agent",
  description:
    "Every enabled agent account in the lab, by name: its handle (what @mentions it and what open_dm takes as @handle), its name and its owner. For picking whom to message or add to a channel; to manage your own, use list_my_agents.",
  kind: "query",
  input: z.object({}),
  run: async () => {
    const rows = await db
      .select({
        id: agents.id,
        handle: agents.handle,
        name: agents.name,
        ownerId: agents.ownerId,
        owner: user.name,
      })
      .from(agents)
      .innerJoin(user, eq(user.id, agents.ownerId))
      .where(isNull(agents.disabledAt))
      .orderBy(asc(agents.name))
    return {
      agents: rows.map((r) => ({
        id: r.id,
        handle: r.handle,
        name: r.name,
        owner: { id: r.ownerId, name: r.owner },
        label: `${r.name}(${r.owner} 的 agent)`,
      })),
    }
  },
})

export const createAgentKey = defineAction({
  name: "create_agent_key",
  title: "發 agent 金鑰",
  description: `Issues a key for one of the signed-in member's agents and returns it once (only its hash is kept). The agent uses it as a bearer token on /mcp, /api/actions and /api/inbox/stream, where it acts as the agent: only in chat, only in channels it was added to. Give it straight to the agent's own configuration. At most ${MAX_KEYS} active keys per agent.`,
  kind: "mutation",
  additive: true,
  input: z.object({
    agent_id: agentId,
    name: z.string().trim().min(1, "請填名稱").max(60, "名稱最多 60 字"),
  }),
  run: async (actor, input) => {
    const agent = await manageable(actor, input.agent_id)
    if (agent.disabledAt) throw new Refusal("這個 agent 已停用")
    const token = PREFIX + randomBytes(32).toString("base64url")
    return db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext('agent_keys'), hashtext(${agent.id}))`
      )
      const [{ n }] = await tx
        .select({ n: count() })
        .from(agentKeys)
        .where(
          and(eq(agentKeys.agentId, agent.id), isNull(agentKeys.revokedAt))
        )
      if (n >= MAX_KEYS)
        throw new Refusal(`每個 agent 最多 ${MAX_KEYS} 把金鑰，先撤銷不用的`)
      const [row] = await tx
        .insert(agentKeys)
        .values({
          agentId: agent.id,
          name: input.name,
          tokenHash: hash(token),
          prefix: token.slice(0, PREFIX.length + 6),
        })
        .returning({ id: agentKeys.id, name: agentKeys.name })
      return { ...row, agent_id: agent.id, token }
    })
  },
})

export const revokeAgentKey = defineAction({
  name: "revoke_agent_key",
  title: "撤銷 agent 金鑰",
  description:
    "Revokes one agent key by id (from list_my_agents) so it stops working at once, open streams included within a minute. The owner may, and a portal admin may revoke anyone's.",
  kind: "mutation",
  idempotent: true,
  input: z.object({ id: z.uuid("找不到這把金鑰") }),
  run: async (actor, { id }) => {
    const [key] = await db
      .select({ agentId: agentKeys.agentId })
      .from(agentKeys)
      .where(and(eq(agentKeys.id, id), isNull(agentKeys.revokedAt)))
    if (!key) throw new Refusal("找不到這把金鑰")
    await manageable(actor, key.agentId, { admin: true })
    const [row] = await db
      .update(agentKeys)
      .set({ revokedAt: new Date(), revokedBy: actor.userId })
      .where(and(eq(agentKeys.id, id), isNull(agentKeys.revokedAt)))
      .returning({ id: agentKeys.id, name: agentKeys.name })
    if (!row) throw new Refusal("找不到這把金鑰")
    return row
  },
})

export type AgentKeyCheck =
  | { ok: true; agentId: string; ownerId: string; keyId: string }
  | { ok: false; status: 401 | 403 | 503; error: string }

/** Checks an agent key. Not an action: the caller has no session yet. The
 * agent must be enabled and its owner still a lab member; an owner who
 * left stops the agent for good, until someone enables it again. */
export async function checkAgentKey(
  token: string,
  { touch = true }: { touch?: boolean } = {}
): Promise<AgentKeyCheck> {
  const unauthorized = {
    ok: false,
    status: 401,
    error: "invalid or revoked key",
  } as const
  if (!TOKEN.test(token)) return unauthorized
  const [row] = await db
    .select({
      keyId: agentKeys.id,
      agentId: agents.id,
      ownerId: agents.ownerId,
      disabledAt: agents.disabledAt,
    })
    .from(agentKeys)
    .innerJoin(agents, eq(agents.id, agentKeys.agentId))
    .where(
      and(eq(agentKeys.tokenHash, hash(token)), isNull(agentKeys.revokedAt))
    )
  if (!row) return unauthorized
  if (row.disabledAt) return { ok: false, status: 403, error: "agent disabled" }
  try {
    if (!(await isLabMember(row.ownerId))) {
      await db
        .update(agents)
        .set({ disabledAt: new Date() })
        .where(and(eq(agents.id, row.agentId), isNull(agents.disabledAt)))
      return { ok: false, status: 403, error: "owner is not a lab member" }
    }
  } catch {
    return { ok: false, status: 503, error: "cannot confirm membership now" }
  }
  if (touch)
    await db
      .update(agentKeys)
      .set({ lastUsedAt: sql`now()` })
      .where(eq(agentKeys.id, row.keyId))
  return {
    ok: true,
    agentId: row.agentId,
    ownerId: row.ownerId,
    keyId: row.keyId,
  }
}
