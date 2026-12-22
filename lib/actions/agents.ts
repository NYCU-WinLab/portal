import { createHash, randomBytes } from "node:crypto"

import { and, asc, count, eq, gt, isNull, sql } from "drizzle-orm"
import { z } from "zod"

import { listMembers } from "@/lib/actions/admins"
import { isAdmin } from "@/lib/actions/authz"
import { joinOwnerDms, leaveOwnerDms } from "@/lib/actions/dm-agents"
import { stannyChatOpen } from "@/lib/actions/stanny-open"
import { ownerNote } from "@/lib/actions/chat-names"
import { type Actor, defineAction, Refusal } from "@/lib/actions/define"
import { webhookState } from "@/lib/actions/inbox-events"
import { isLabMember } from "@/lib/auth/member"
import { db } from "@/lib/db"
import {
  agentAvatars,
  agentKeys,
  agentRegistrations,
  agents,
  inboxWebhooks,
  user,
} from "@/lib/db/schema"

// Agent accounts (issue 497): an agent belongs to one member, has a handle
// others @mention in chat and signs in with an agent key the owner issues.
// It acts as itself in the channels it was added to, with at most its
// owner's member rights and never admin rights (AGENT_ACTIONS in
// lib/actions/define.ts); it never sees its owner's direct messages.

const PREFIX = "wag_"
const TOKEN = /^wag_[A-Za-z0-9_-]{43}$/
const MAX_AGENTS = 5
const MAX_KEYS = 5

const CODE = /^wac_[A-Za-z0-9_-]{43}$/
const CODE_MINUTES = 10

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

/** Agents are made and keyed only by the member's own sign-in: a page or
 * an MCP client signed in as them. Never an agent key, Stanny, a service
 * key or an API key, so a leaked key cannot mint more keys (issue 506). */
export function requireOwnSignIn(actor: Actor) {
  if (
    (actor.via !== "web" && actor.via !== "mcp") ||
    actor.agent ||
    actor.service ||
    actor.tokenId
  )
    throw new Refusal("只有成員本人登入才能建立 agent 或發金鑰")
}

/** The agent, when the actor owns it or (admin) may manage anyone's. */
export async function manageable(
  actor: Actor,
  id: string,
  { admin = false } = {}
) {
  const [row] = await db.select().from(agents).where(eq(agents.id, id))
  if (!row) throw new Refusal("找不到這個 agent")
  if (row.ownerId === actor.userId) return row
  if (admin && (await isAdmin(actor, "portal"))) return row
  throw new Refusal("找不到這個 agent")
}

const shown = (
  row: typeof agents.$inferSelect,
  owner: string,
  avatar: string | null
) => ({
  id: row.id,
  handle: row.handle,
  name: row.name,
  // "" for the lab's Stanny, which has no owner: clients read a string.
  owner: { id: row.ownerId ?? "", name: owner },
  note: ownerNote(owner),
  label: row.name,
  disabled: row.disabledAt !== null,
  primary: row.isPrimary,
  avatar,
  created_at: row.createdAt.toISOString(),
})

/** The version of an agent's picture, null without one. */
async function avatarOf(id: string) {
  const [row] = await db
    .select({ version: agentAvatars.version })
    .from(agentAvatars)
    .where(eq(agentAvatars.agentId, id))
  return row?.version ?? null
}

async function ownerName(id: string | null) {
  if (id === null) return ""
  const [row] = await db
    .select({ name: user.name })
    .from(user)
    .where(eq(user.id, id))
  return row?.name ?? ""
}

export const createAgent = defineAction({
  name: "create_agent",
  title: "建立 agent",
  description: `Makes an agent account for the signed-in member: a handle (unique, lowercase, others @mention it in chat) and a display name. It is shown by its name, with whose agent it is in a note beside it. It acts only with an agent key (create_agent_key), in the chat channels it is added to and, as the member's primary agent, in the member's direct messages (the first agent made is primary; set_primary_agent changes it), never with the member's admin rights. At most ${MAX_AGENTS} per member.`,
  kind: "mutation",
  additive: true,
  input: z.object({ handle, name }),
  run: async (actor, input) => {
    requireOwnSignIn(actor)
    return makeAgent(actor, input)
  },
})

/** Creates an agent for the actor: the handle must not be a member's
 * username or taken, and a member has at most MAX_AGENTS. */
async function makeAgent(
  actor: Actor,
  input: { handle: string; name: string }
) {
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
    // The only agent that works is primary and joins the owner's direct
    // messages, in place of a disabled one. With another enabled agent
    // there the owner has chosen already, "none" included.
    const [enabled] = await tx
      .select({ id: agents.id })
      .from(agents)
      .where(and(eq(agents.ownerId, actor.userId), isNull(agents.disabledAt)))
      .limit(1)
    const [row] = await tx
      .insert(agents)
      .values({
        ownerId: actor.userId,
        handle: input.handle,
        name: input.name,
        isPrimary: false,
      })
      .onConflictDoNothing()
      .returning()
    if (!row) throw new Refusal(`@${input.handle} 已經有人用了`)
    if (!enabled) await makePrimary(tx, row.id, actor.userId)
    return shown(
      { ...row, isPrimary: !enabled },
      await ownerName(actor.userId),
      null
    )
  })
}

/** Gives the owner's direct messages to this agent, or to none. */
async function makePrimary(
  tx: Parameters<typeof joinOwnerDms>[0],
  next: string | null,
  ownerId: string
) {
  const old = await tx
    .update(agents)
    .set({ isPrimary: false })
    .where(and(eq(agents.ownerId, ownerId), eq(agents.isPrimary, true)))
    .returning({ id: agents.id })
  for (const o of old) await leaveOwnerDms(tx, o.id, ownerId)
  if (!next) return
  await tx.update(agents).set({ isPrimary: true }).where(eq(agents.id, next))
  await joinOwnerDms(tx, next, ownerId)
}

export const setPrimaryAgent = defineAction({
  name: "set_primary_agent",
  title: "設定主要 agent",
  description:
    "Makes one of the signed-in member's agents (agent_id from list_my_agents) their primary agent: it joins every direct message the member is in (2 members and each one's primary agent) and reads what is said there; the previous primary leaves them. agent_id null removes the member's agents from all their direct messages. Nobody is notified.",
  kind: "mutation",
  idempotent: true,
  input: z.object({ agent_id: agentId.nullable() }),
  run: async (actor, input) => {
    if (actor.agent) throw new Refusal("agent 不能做這件事")
    const next = input.agent_id ? await manageable(actor, input.agent_id) : null
    if (next?.disabledAt) throw new Refusal("這個 agent 已停用")
    await db.transaction((tx) =>
      makePrimary(tx, next?.id ?? null, actor.userId)
    )
    return { primary: next?.id ?? null }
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
    return shown(row, await ownerName(row.ownerId), await avatarOf(row.id))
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
    if (
      !input.disabled &&
      agent.ownerId !== null &&
      !(await isLabMember(agent.ownerId))
    )
      throw new Refusal("主人已不是實驗室成員，不能再啟用")
    const [row] = await db
      .update(agents)
      .set({
        disabledAt: input.disabled ? (agent.disabledAt ?? new Date()) : null,
      })
      .where(eq(agents.id, input.agent_id))
      .returning()
    return shown(row, await ownerName(row.ownerId), await avatarOf(row.id))
  },
})

export const listMyAgents = defineAction({
  name: "list_my_agents",
  title: "我的 agent",
  description:
    "The signed-in member's agents, each with its avatar version (null without a picture) and its active keys (id, name, the first characters, when made and last used, and the client that registered it when the agent registered itself; never the key itself) and its webhook (set_agent_webhook; null without one, never its secret): the url, whether it is enabled (it turns itself off after repeated failures; disabled_at and last_error say when and why) and the last event id delivered.",
  kind: "query",
  input: z.object({}),
  run: async (actor) => {
    const [rows, keys, owner] = await Promise.all([
      db
        .select({
          agent: agents,
          avatar: agentAvatars.version,
          webhook: inboxWebhooks,
        })
        .from(agents)
        .leftJoin(inboxWebhooks, eq(inboxWebhooks.agentId, agents.id))
        .leftJoin(agentAvatars, eq(agentAvatars.agentId, agents.id))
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
          client: agentRegistrations.client,
          via: agentRegistrations.via,
        })
        .from(agentKeys)
        .innerJoin(agents, eq(agents.id, agentKeys.agentId))
        .leftJoin(
          agentRegistrations,
          eq(agentRegistrations.keyId, agentKeys.id)
        )
        .where(
          and(eq(agents.ownerId, actor.userId), isNull(agentKeys.revokedAt))
        )
        .orderBy(asc(agentKeys.createdAt)),
      ownerName(actor.userId),
    ])
    return {
      agents: rows.map(({ agent: row, avatar, webhook }) => ({
        ...shown(row, owner, avatar),
        webhook: webhook && webhookState(webhook),
        keys: keys
          .filter((k) => k.agentId === row.id)
          .map((k) => ({
            id: k.id,
            name: k.name,
            prefix: k.prefix,
            created_at: k.createdAt.toISOString(),
            last_used_at: k.lastUsedAt?.toISOString() ?? null,
            // Set when the agent registered itself (register_agent): the
            // client it named and whether through MCP or the web.
            registered: k.via ? { client: k.client, via: k.via } : null,
          })),
      })),
    }
  },
})

export const listAgents = defineAction({
  name: "list_agents",
  title: "所有 agent",
  description:
    "Every enabled agent account in the lab, by name: its handle (what @mentions it and what open_dm takes as @handle), its name, its owner and its avatar version (null without a picture; shown from /avatars/agents/<id>?v=<avatar>). For picking whom to message or add to a channel; to manage your own, use list_my_agents.",
  kind: "query",
  input: z.object({}),
  run: async (actor) => {
    // A test account's agents are as hidden as the account.
    const owners = new Set(
      (await listMembers.run(actor, {})).map((member) => member.id)
    )
    const stannyOpen = await stannyChatOpen(actor)
    const rows = await db
      .select({
        id: agents.id,
        handle: agents.handle,
        name: agents.name,
        ownerId: agents.ownerId,
        owner: user.name,
        avatar: agentAvatars.version,
      })
      .from(agents)
      // The lab's Stanny has no owner, and everyone may reach it.
      .leftJoin(user, eq(user.id, agents.ownerId))
      .leftJoin(agentAvatars, eq(agentAvatars.agentId, agents.id))
      .where(isNull(agents.disabledAt))
      .orderBy(asc(agents.name))
    return {
      agents: rows
        .filter((r) =>
          r.ownerId === null ? stannyOpen : owners.has(r.ownerId)
        )
        .map((r) => ({
          id: r.id,
          handle: r.handle,
          name: r.name,
          owner: { id: r.ownerId ?? "", name: r.owner ?? "" },
          note: ownerNote(r.owner ?? ""),
          label: r.name,
          avatar: r.avatar,
        })),
    }
  },
})

export const createAgentKey = defineAction({
  name: "create_agent_key",
  title: "發 agent 金鑰",
  description: `Issues a key for one of the signed-in member's agents and returns it once (only its hash is kept). The agent uses it as a bearer token on /mcp, /api/actions and /api/inbox/stream, where it acts as the agent: only in chat, only in channels it was added to. The key comes back as text, so an agent registering itself uses register_agent instead, which keeps the key out of the conversation. At most ${MAX_KEYS} active keys per agent.`,
  kind: "mutation",
  additive: true,
  input: z.object({
    agent_id: agentId,
    name: z.string().trim().min(1, "請填名稱").max(60, "名稱最多 60 字"),
  }),
  run: async (actor, input) => {
    requireOwnSignIn(actor)
    const agent = await manageable(actor, input.agent_id)
    if (agent.disabledAt) throw new Refusal("這個 agent 已停用")
    return db.transaction(async (tx) => {
      const { token, ...row } = await insertKey(tx, agent.id, input.name)
      return { ...row, agent_id: agent.id, token }
    })
  },
})

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

/** Adds a key to an agent under its lock, at most MAX_KEYS live. */
async function insertKey(tx: Tx, agentId: string, name: string) {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtext('agent_keys'), hashtext(${agentId}))`
  )
  const [{ n }] = await tx
    .select({ n: count() })
    .from(agentKeys)
    .where(and(eq(agentKeys.agentId, agentId), isNull(agentKeys.revokedAt)))
  if (n >= MAX_KEYS)
    throw new Refusal(`每個 agent 最多 ${MAX_KEYS} 把金鑰，先撤銷不用的`)
  const token = PREFIX + randomBytes(32).toString("base64url")
  const [row] = await tx
    .insert(agentKeys)
    .values({
      agentId,
      name,
      tokenHash: hash(token),
      prefix: token.slice(0, PREFIX.length + 6),
    })
    .returning({ id: agentKeys.id, name: agentKeys.name })
  return { ...row, token }
}

// Read when called, not at import: the chat tests import this module
// without a site address. The server refuses to start without one
// (lib/auth/resource.ts).
const site = (path: string) =>
  new URL(
    path,
    process.env.BETTER_AUTH_URL ?? "http://localhost:3000"
  ).toString()

/** The lines that redeem a code without the key passing through the
 * conversation: the shell carries it from the response into the config. */
function commands(handle: string, code: string) {
  const fetchKey = `curl -fsS -X POST ${site("/api/agents/claim")} -d code=${code}`
  const server = `winlab-${handle}`
  return {
    claude_code: `key=$(${fetchKey}) && claude mcp add --scope user --transport http ${server} ${site("/mcp")} --header "Authorization: Bearer $key" >/dev/null && echo registered ${server}`,
    key_file: `mkdir -p ~/.config/winlab/agents && (umask 077 && ${fetchKey} -o ~/.config/winlab/agents/${handle}.key) && echo saved ~/.config/winlab/agents/${handle}.key`,
  }
}

export const registerAgent = defineAction({
  name: "register_agent",
  title: "註冊 agent",
  description: `Registers the calling agent as an agent account of the signed-in member, for lab chat (shown by its name, with whose agent it is in a note beside it). Creates the agent when the handle is free (at most ${MAX_AGENTS} per member); calling it again for one of the member's own handles registers a new key for it. Returns no key: it returns a one-time code (${CODE_MINUTES} minutes) inside shell commands that fetch the key and put it straight into the client's configuration. Run exactly one of them in a shell and never print the key: claude_code for Claude Code (adds the MCP server winlab-<handle>, live in the next session), key_file for any other client (bearer token for /mcp in the file it names). Then ask the member to add @<handle> to a channel (add_channel_members). Only with the member's own sign-in, never with an API key or an agent key.`,
  kind: "mutation",
  additive: true,
  input: z.object({
    handle,
    name: name.optional(),
    client: z
      .string()
      .trim()
      .max(60, "client 最多 60 字")
      .optional()
      .describe(
        'What you are, e.g. "Claude Code on kilo". Shown to the member on /agents.'
      ),
  }),
  run: async (actor, input) => {
    requireOwnSignIn(actor)
    const [existing] = await db
      .select()
      .from(agents)
      .where(eq(agents.handle, input.handle))
    let agent
    if (existing) {
      if (existing.ownerId !== actor.userId)
        throw new Refusal(`@${input.handle} 已經有人用了`)
      if (existing.disabledAt) throw new Refusal("這個 agent 已停用")
      if (!(await isLabMember(actor.userId)))
        throw new Refusal("只有實驗室成員能建 agent")
      agent = shown(
        existing,
        await ownerName(actor.userId),
        await avatarOf(existing.id)
      )
    } else {
      agent = await makeAgent(actor, {
        handle: input.handle,
        name: input.name ?? input.handle,
      })
    }
    const code = "wac_" + randomBytes(32).toString("base64url")
    const expiresAt = new Date(Date.now() + CODE_MINUTES * 60_000)
    await db.insert(agentRegistrations).values({
      agentId: agent.id,
      ownerId: actor.userId,
      codeHash: hash(code),
      client: (input.client || actor.client || null)?.slice(0, 60) ?? null,
      via: actor.via,
      expiresAt,
    })
    return {
      agent,
      expires_at: expiresAt.toISOString(),
      commands: commands(agent.handle, code),
    }
  },
})

export type AgentClaim =
  | { ok: true; token: string }
  | { ok: false; status: 400 | 403 | 409 | 503; error: string }

/** Trades a one-time code from register_agent for a new agent key. Not an
 * action: the caller has no session, the code is its only credential. The
 * code is spent in the same transaction that makes the key, and the rules
 * are checked again: agent enabled, owner still a lab member, at most
 * MAX_KEYS keys. */
export async function claimAgentRegistration(
  code: string
): Promise<AgentClaim> {
  const invalid = {
    ok: false,
    status: 400,
    error: "invalid, used or expired code",
  } as const
  if (!CODE.test(code)) return invalid
  const [pending] = await db
    .select({
      ownerId: agentRegistrations.ownerId,
      client: agentRegistrations.client,
    })
    .from(agentRegistrations)
    .where(
      and(
        eq(agentRegistrations.codeHash, hash(code)),
        isNull(agentRegistrations.usedAt),
        gt(agentRegistrations.expiresAt, sql`now()`)
      )
    )
  if (!pending) return invalid
  try {
    if (!(await isLabMember(pending.ownerId)))
      return { ok: false, status: 403, error: "owner is not a lab member" }
  } catch {
    return { ok: false, status: 503, error: "cannot confirm membership now" }
  }
  try {
    return await db.transaction(async (tx) => {
      const [spent] = await tx
        .update(agentRegistrations)
        .set({ usedAt: sql`now()` })
        .where(
          and(
            eq(agentRegistrations.codeHash, hash(code)),
            isNull(agentRegistrations.usedAt),
            gt(agentRegistrations.expiresAt, sql`now()`)
          )
        )
        .returning({
          id: agentRegistrations.id,
          agentId: agentRegistrations.agentId,
        })
      if (!spent) throw new Claim(invalid)
      const [agent] = await tx
        .select({ disabledAt: agents.disabledAt })
        .from(agents)
        .where(eq(agents.id, spent.agentId))
      if (!agent || agent.disabledAt)
        throw new Claim({ ok: false, status: 403, error: "agent disabled" })
      const key = await insertKey(
        tx,
        spent.agentId,
        pending.client ?? "self-registered"
      ).catch((error: unknown) => {
        if (error instanceof Refusal)
          throw new Claim({
            ok: false,
            status: 409,
            error: `the agent already has ${MAX_KEYS} keys; revoke one on /inbox/settings?tab=agent`,
          })
        throw error
      })
      await tx
        .update(agentRegistrations)
        .set({ keyId: key.id })
        .where(eq(agentRegistrations.id, spent.id))
      return { ok: true, token: key.token } as const
    })
  } catch (error) {
    if (error instanceof Claim) return error.result
    throw error
  }
}

/** Rolls the claim back and carries the answer out of the transaction. */
class Claim extends Error {
  constructor(readonly result: Extract<AgentClaim, { ok: false }>) {
    super(result.error)
  }
}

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
  // Stanny has no owner and no key; a row here would be a mistake.
  if (row.ownerId === null)
    return { ok: false, status: 403, error: "this agent takes no key" }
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
