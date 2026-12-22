import { createHash } from "node:crypto"

import { and, count, desc, eq, gt, inArray, lt, sql } from "drizzle-orm"
import { z } from "zod"

import { manageable, requireOwnSignIn } from "@/lib/actions/agents"
import { defineAction, Refusal } from "@/lib/actions/define"
import { currentOwner, listMySshKeys } from "@/lib/actions/keys"
import { cidr } from "@/lib/cidr"
import { db } from "@/lib/db"
import {
  agentKeys,
  agents,
  agentSsh,
  agentSshCertificates,
  agentSshServices,
  sshServices,
} from "@/lib/db/schema"
import { emitErrorLog } from "@/lib/otel"
import { RateLimited } from "@/lib/refusal"
import { agentPrincipal } from "@/lib/ssh-certificate-lines"
import { parsePublicKey } from "@/lib/ssh-keys"
import { agentCaReady, signAgentCertificate } from "@/lib/step-ca"

// SSH certificates for agents (issue 826): an agent sends a public key with
// its agent key and gets a short certificate from the lab CA, with no
// browser. Off until its owner turns it on. The certificate names the agent
// (agent:<handle>) and the services its owner picked (svc:<slug>), never
// the owner's own account. Its row is committed before the CA is asked: the
// CA asks back (authorizeAgentCertificate) and signs only what is on
// record, once.

const PER_HOUR = 30
const DEFAULT_HOURS = 1
const MAX_HOURS = 24
const MAX_SOURCES = 20
/** Clocks differ: a certificate starts a minute ago, as step-ca's own do. */
const BACKDATE_S = 60
/** How long the CA has to ask back. */
const PENDING_S = 60
const KEEP_DAYS = 365
const EXTENSIONS = ["permit-port-forwarding", "permit-pty"]
/** What an agent makes for itself; the CA takes no RSA under 2048 bits. */
const KEY_TYPE = /^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp(256|384|521))$/

const hash = (blob: string) =>
  createHash("sha256").update(blob, "base64").digest("hex")
const agentId = z.uuid("找不到這個 agent")

/** What a refusal is recorded as, and what the agent is told. */
const refusals = {
  not_ready: "實驗室 CA 還沒開放給 agent",
  disabled: "這個 agent 已停用",
  key_revoked: "這把 agent 金鑰已撤銷",
  ssh_off: "主人還沒替這個 agent 開啟 SSH",
  owner: "主人現在不是實驗室成員",
  public_key: "這不是能簽的 SSH 公鑰，請送 .pub 檔的整行內容",
  directory: "現在無法確認主人的身分，請稍後再試",
  ca: "實驗室 CA 沒有簽發，請稍後再試",
} as const
type Reason = keyof typeof refusals

export const getAgentSsh = defineAction({
  name: "get_agent_ssh",
  title: "agent 的 SSH 設定",
  description:
    "Whether one of the signed-in member's agents (agent_id from list_my_agents) may get SSH certificates from the lab CA, the services the member may use with whether each is on for the agent, the networks it must connect from (empty: anywhere), and its last 50 certificate requests, newest first: when, status (issued; refused with a reason; authorized when the CA was told yes and its answer never came back; pending while it runs), the services, the networks and until when it is valid. The id is the one in the certificate's key id, which a machine's log shows. Never a key.",
  kind: "query",
  input: z.object({ agent_id: agentId }),
  run: async (actor, { agent_id }) => {
    await manageable(actor, agent_id)
    const [[settings], picked, mine, log] = await Promise.all([
      db.select().from(agentSsh).where(eq(agentSsh.agentId, agent_id)),
      db
        .select({ slug: sshServices.slug })
        .from(agentSshServices)
        .innerJoin(sshServices, eq(sshServices.id, agentSshServices.serviceId))
        .where(eq(agentSshServices.agentId, agent_id)),
      listMySshKeys.run(actor, {}),
      db
        .select()
        .from(agentSshCertificates)
        .where(eq(agentSshCertificates.agentId, agent_id))
        .orderBy(desc(agentSshCertificates.at))
        .limit(50),
    ])
    const on = new Set(picked.map((one) => one.slug))
    return {
      agent_id,
      enabled: settings?.enabled ?? false,
      services: mine.services.map(({ slug, name }) => ({
        slug,
        name,
        on: on.has(slug),
      })),
      source_addresses: settings?.sourceAddresses ?? [],
      certificates: log.map((row) => ({
        id: row.id,
        at: row.at.toISOString(),
        status: row.status,
        reason: row.reason,
        services: row.services,
        source_addresses: row.sourceAddresses,
        valid_before: row.validBefore?.toISOString() ?? null,
      })),
    }
  },
})

export const setAgentSsh = defineAction({
  name: "set_agent_ssh",
  title: "設定 agent 的 SSH",
  description: `Lets one of the signed-in member's agents (agent_id from list_my_agents) get SSH certificates from the lab CA by itself, or stops it (enabled false). Off for every agent until its owner turns it on. services are slugs from get_agent_ssh, only ones the member may use; source_addresses are addresses or networks (203.0.113.7, 10.0.0.0/8) the agent must connect from, at most ${MAX_SOURCES}, empty for anywhere. A machine behind a jump host sees the jump host's address, so list that one too. Either list left out stays as it is. Turning it off, or taking a service away, stops the next certificate at once; one already issued works on machines that only trust the CA until it expires (${MAX_HOURS} hours at most). Only with the member's own sign-in; ask the member before turning it on.`,
  kind: "mutation",
  idempotent: true,
  input: z.object({
    agent_id: agentId,
    enabled: z.boolean(),
    services: z.array(z.string().trim().min(1).max(32)).max(50).optional(),
    source_addresses: z
      .array(z.string().trim().max(60))
      .max(MAX_SOURCES, `來源位址最多 ${MAX_SOURCES} 個`)
      .optional(),
  }),
  run: async (actor, input) => {
    requireOwnSignIn(actor)
    const agent = await manageable(actor, input.agent_id)
    if (agent.ownerId !== actor.userId) throw new Refusal("找不到這個 agent")
    const sources = input.source_addresses?.map((text) => {
      const network = cidr(text)
      if (!network)
        throw new Refusal(
          `「${text}」不是位址或網段，例如 203.0.113.7 或 10.0.0.0/8`
        )
      return network
    })
    const wanted = input.services && [...new Set(input.services)]
    if (wanted) {
      const mine = await listMySshKeys.run(actor, {})
      const may = new Set(mine.services.map((service) => service.slug))
      const not = wanted.find((slug) => !may.has(slug))
      // The same answer for one that does not exist.
      if (not) throw new Refusal(`你不能用「${not}」這個服務`)
    }
    await db.transaction(async (tx) => {
      const sourceAddresses = sources && [...new Set(sources)]
      await tx
        .insert(agentSsh)
        .values({
          agentId: agent.id,
          enabled: input.enabled,
          sourceAddresses: sourceAddresses ?? [],
        })
        .onConflictDoUpdate({
          target: agentSsh.agentId,
          set: {
            enabled: input.enabled,
            ...(sourceAddresses && { sourceAddresses }),
            updatedAt: new Date(),
          },
        })
      if (!wanted) return
      await tx
        .delete(agentSshServices)
        .where(eq(agentSshServices.agentId, agent.id))
      if (wanted.length === 0) return
      await tx.insert(agentSshServices).select(
        tx
          .select({
            agentId: sql<string>`${agent.id}::uuid`.as("agent_id"),
            serviceId: sshServices.id,
          })
          .from(sshServices)
          .where(inArray(sshServices.slug, wanted))
      )
    })
    return { agent_id: agent.id, enabled: input.enabled }
  },
})

export const issueSshCertificate = defineAction({
  name: "issue_ssh_certificate",
  title: "領 SSH 憑證",
  description: `For an agent account signed in with its agent key: a short SSH user certificate from the lab CA for a public key the agent made itself (ssh-keygen -t ed25519). Save certificate beside the private key as <key>-cert.pub and ssh uses it. It names the agent and the services its owner turned on, never the owner's own account; the owner sets those and the networks it works from, and there is no way to ask for more. hours is 1 to ${MAX_HOURS}, ${DEFAULT_HOURS} by default. At most ${PER_HOUR} requests an hour. The owner sees every request. Never send a private key.`,
  kind: "mutation",
  additive: true,
  input: z.strictObject({
    public_key: z.string().trim().min(1, refusals.public_key).max(8192),
    hours: z
      .number()
      .int()
      .min(1, "hours 最少 1")
      .max(MAX_HOURS, `hours 最多 ${MAX_HOURS}`)
      .default(DEFAULT_HOURS),
  }),
  run: async (actor, input) => {
    if (actor.agent !== "account" || !actor.agentId)
      throw new Refusal("只有 agent 用自己的金鑰才能領")
    const id = await openRequest(actor.agentId, actor.tokenId)
    const refuse = (reason: Reason) => refuseRequest(id, reason)

    if (!agentCaReady()) return refuse("not_ready")
    const [agent] = await db
      .select({
        handle: agents.handle,
        ownerId: agents.ownerId,
        disabledAt: agents.disabledAt,
        enabled: agentSsh.enabled,
        sourceAddresses: agentSsh.sourceAddresses,
      })
      .from(agents)
      .leftJoin(agentSsh, eq(agentSsh.agentId, agents.id))
      .where(eq(agents.id, actor.agentId))
    if (!agent?.ownerId || agent.disabledAt) return refuse("disabled")
    if (!agent.enabled) return refuse("ssh_off")
    const key = parsePublicKey(input.public_key)
    if (!key || !KEY_TYPE.test(key.type)) return refuse("public_key")

    let owner: Awaited<ReturnType<typeof currentOwner>>
    try {
      owner = await currentOwner(agent.ownerId)
    } catch (error) {
      // Keycloak could not say: nothing is signed.
      emitErrorLog(error, { "agent.id": actor.agentId })
      return refuse("directory")
    }
    if (!owner) return refuse("owner")
    const picked = await db
      .select({ slug: sshServices.slug })
      .from(agentSshServices)
      .innerJoin(sshServices, eq(sshServices.id, agentSshServices.serviceId))
      .where(eq(agentSshServices.agentId, actor.agentId))
    const may = new Set(owner.services)
    const services = picked
      .map((one) => one.slug)
      .filter((slug) => may.has(slug))
      .sort()

    const sourceAddresses = agent.sourceAddresses ?? []
    const validAfter = Math.floor(Date.now() / 1000) - BACKDATE_S
    const validBefore = validAfter + input.hours * 3600
    await db
      .update(agentSshCertificates)
      .set({
        owner: owner.username,
        services,
        sourceAddresses,
        publicKeyHash: hash(key.blob),
        validAfter: new Date(validAfter * 1000),
        validBefore: new Date(validBefore * 1000),
      })
      .where(eq(agentSshCertificates.id, id))
    const names = named(id, agent.handle, owner.username, services)
    let certificate: string
    try {
      certificate = await signAgentCertificate(key, {
        ...names,
        validAfter,
        validBefore,
        sourceAddresses,
      })
    } catch (error) {
      emitErrorLog(error, { "agent.id": actor.agentId, "ssh.request": id })
      return refuse("ca")
    }
    await db
      .update(agentSshCertificates)
      .set({ status: "issued" })
      .where(eq(agentSshCertificates.id, id))
    return {
      certificate,
      key_id: names.keyId,
      principals: names.principals,
      source_addresses: sourceAddresses,
      valid_before: new Date(validBefore * 1000).toISOString(),
    }
  },
})

/** What the certificate of a request says about whose it is. */
const named = (
  id: string,
  handle: string,
  owner: string,
  services: string[]
) => ({
  keyId: `${agentPrincipal(handle)} owner:${owner} id:${id}`,
  principals: [
    agentPrincipal(handle),
    ...services.map((slug) => `svc:${slug}`),
  ],
})

/** Records a request before anything is decided, so every refusal is on
 * the owner's list; over the hourly limit nothing more is written. */
async function openRequest(agent: string, keyId?: string) {
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext('agent_ssh'), hashtext(${agent}))`
    )
    const [{ n }] = await tx
      .select({ n: count() })
      .from(agentSshCertificates)
      .where(
        and(
          eq(agentSshCertificates.agentId, agent),
          gt(agentSshCertificates.at, sql`now() - interval '1 hour'`)
        )
      )
    if (n >= PER_HOUR)
      throw new RateLimited(`每小時最多領 ${PER_HOUR} 次，請稍後再試`, 3600)
    await tx
      .delete(agentSshCertificates)
      .where(
        and(
          eq(agentSshCertificates.agentId, agent),
          lt(
            agentSshCertificates.at,
            sql`now() - make_interval(days => ${KEEP_DAYS})`
          )
        )
      )
    const [row] = await tx
      .insert(agentSshCertificates)
      .values({
        agentId: agent,
        keyId: keyId ?? null,
        status: "pending",
        services: [],
        sourceAddresses: [],
      })
      .returning({ id: agentSshCertificates.id })
    return row.id
  })
}

/** Records why and refuses. A request the CA was already told yes for
 * stays authorized: it may have been signed. */
async function refuseRequest(id: string, reason: Reason): Promise<never> {
  await db
    .update(agentSshCertificates)
    .set({
      status: sql`case when ${agentSshCertificates.status} = 'authorized' then 'authorized' else 'refused' end`,
      reason,
      publicKeyHash: null,
    })
    .where(eq(agentSshCertificates.id, id))
  throw new Refusal(refusals[reason])
}

/** Records a request turned away at the door: a key that was revoked, or
 * one of a disabled agent. An unknown key belongs to nobody's list. */
export async function recordRefusedKey(token: string) {
  const [key] = await db
    .select({
      id: agentKeys.id,
      agentId: agentKeys.agentId,
      revokedAt: agentKeys.revokedAt,
      disabledAt: agents.disabledAt,
    })
    .from(agentKeys)
    .innerJoin(agents, eq(agents.id, agentKeys.agentId))
    .where(
      eq(agentKeys.tokenHash, createHash("sha256").update(token).digest("hex"))
    )
  if (!key || !(key.revokedAt || key.disabledAt)) return
  await openRequest(key.agentId, key.id)
    .then((id) => refuseRequest(id, key.revokedAt ? "key_revoked" : "disabled"))
    .catch((error: unknown) => {
      if (!(error instanceof Refusal)) throw error
    })
}

const finished = z.object({
  type: z.literal("user"),
  keyId: z.string().max(200),
  principals: z.array(z.string()),
  publicKey: z.string(),
  validAfter: z.number(),
  validBefore: z.number(),
  criticalOptions: z.record(z.string(), z.string()).nullish(),
  extensions: z.record(z.string(), z.string()).nullish(),
})
const REQUEST_ID = / id:([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** Whether the CA may sign this finished certificate: exactly one the
 * portal just asked for, not answered before, for an agent still on. Not an
 * action: the caller is the CA, which cannot prove it is. A caller who is
 * not learns nothing: it would have to know a request's id and key. */
export async function authorizeAgentCertificate(
  input: unknown
): Promise<boolean> {
  const parsed = finished.safeParse(input)
  if (!parsed.success) return false
  const cert = parsed.data
  const id = REQUEST_ID.exec(cert.keyId)?.[1]
  if (!id) return false
  const fresh = and(
    eq(agentSshCertificates.id, id),
    eq(agentSshCertificates.status, "pending"),
    gt(
      agentSshCertificates.at,
      sql`now() - make_interval(secs => ${PENDING_S})`
    ),
    sql`exists (select 1 from ${agents} join ${agentSsh} on ${agentSsh.agentId} = ${agents.id}
      where ${agents.id} = ${agentSshCertificates.agentId}
        and ${agents.disabledAt} is null and ${agentSsh.enabled})`
  )
  const [row] = await db
    .select({ request: agentSshCertificates, handle: agents.handle })
    .from(agentSshCertificates)
    .innerJoin(agents, eq(agents.id, agentSshCertificates.agentId))
    .where(fresh)
  if (!row) return false
  const { request, handle } = row
  if (!request.owner || !request.publicKeyHash) return false
  const names = named(id, handle, request.owner, request.services)
  const sources = request.sourceAddresses.join(",")
  if (
    cert.keyId !== names.keyId ||
    !same(cert.principals, names.principals) ||
    hash(cert.publicKey) !== request.publicKeyHash ||
    cert.validAfter * 1000 !== request.validAfter?.getTime() ||
    cert.validBefore * 1000 !== request.validBefore?.getTime() ||
    !same(
      cert.criticalOptions ?? {},
      sources ? { "source-address": sources } : {}
    ) ||
    !same(Object.entries(cert.extensions ?? {}).sort(), granted)
  )
    return false
  // One statement uses the request up, so it is answered yes once.
  const used = await db
    .update(agentSshCertificates)
    .set({ status: "authorized", publicKeyHash: null })
    .where(fresh)
    .returning({ id: agentSshCertificates.id })
  return used.length === 1
}

const granted = EXTENSIONS.map((name) => [name, ""])
