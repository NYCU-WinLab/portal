import { Refusal } from "./define"
import { createHash, randomBytes } from "node:crypto"

import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  sql,
} from "drizzle-orm"
import { alias } from "drizzle-orm/pg-core"
import { z } from "zod"

import { type Actor, defineAction } from "@/lib/actions/define"
import { db } from "@/lib/db"
import {
  account,
  agents,
  agentSsh,
  agentSshServices,
  sshCas,
  sshCaServices,
  sshKeyChanges,
  sshKeys,
  sshKeyServices,
  sshServiceChoices,
  sshServiceGrants,
  sshServices,
  user,
} from "@/lib/db/schema"
import {
  findKeycloakUser,
  getKeycloakUserGroupPaths,
  labDirectory,
  labStatusOf,
  realmAccounts,
} from "@/lib/keycloak"
import { setSpanAttributes } from "@/lib/otel"
import { memberCaLine } from "@/lib/ssh-ca"
import { agentPrincipal } from "@/lib/ssh-certificate-lines"
import { hostedKeys, hostUsername, keyHostIds, keyHosts } from "@/lib/ssh-keys"
import {
  MAX_READ_KEYS,
  type ReadKey,
  type ReadKeys,
  readPublicKeys,
} from "@/lib/ssh-key-formats"
import { MAX_KEY_TEXT, TOO_LONG } from "@/lib/ssh-key-text"

// SSH keys: a member keeps their public keys here; a service's machines
// read each member's keys with the service's read key (readServiceKeys,
// behind /api/ssh-keys): the keys the member turned on for that service,
// one for each machine they log in from. A member who never chose for a
// service is read their first key; one who chose is read exactly the keys
// that are on, so deleting the last of them leaves the service none. Portal admins make the services
// and, for one that is not open, name who may use it.
// Who may log in is decided when a machine reads, not when a key is put in:
// a grant taken away or a member who left stops being served on the next
// read.

const MAX_KEYS = 20
/** A service whose machines read the list of every member within these days
 * takes members' CAs. One that stopped, or never did, does not. */
const LIST_READ_DAYS = 30
const TOKEN_PREFIX = "wkk_"
const SERVICE_TOKEN = /^wkk_[A-Za-z0-9_-]{43}$/

const hash = (token: string) => createHash("sha256").update(token).digest("hex")

function newToken() {
  const token = TOKEN_PREFIX + randomBytes(32).toString("base64url")
  return {
    token,
    tokenHash: hash(token),
    prefix: token.slice(0, TOKEN_PREFIX.length + 6),
  }
}

export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]
type Change = Omit<typeof sshKeyChanges.$inferInsert, "actorId">

/** One member's key changes run one at a time (until the transaction ends). */
export const lockKeys = (tx: Tx, userId: string) =>
  tx.execute(
    sql`select pg_advisory_xact_lock(hashtext(${`ssh_keys:${userId}`}))`
  )

/** One key is added as a login key or registered as a CA one at a time, so
 * it never becomes both. In one order, so two members never wait on each
 * other. */
export async function lockFingerprints(tx: Tx, fingerprints: string[]) {
  for (const one of [...new Set(fingerprints)].sort())
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`ssh_fingerprint:${one}`}))`
    )
}

export const record = (tx: Tx, actor: Actor, change: Change) =>
  tx.insert(sshKeyChanges).values({ actorId: actor.userId, ...change })

/**
 * Takes a member's keys and CAs out of one service. A key on for a service means
 * the member chose for it, but code before ssh_service_choices left such
 * keys without a choice row; write it first, or the service would be read
 * the member's first key, which they never turned on for it.
 */
const clearServiceKeys = async (tx: Tx, serviceId: string, userId: string) => {
  await tx
    .delete(sshCaServices)
    .where(
      and(
        eq(sshCaServices.serviceId, serviceId),
        sql`${sshCaServices.caId} in (select id from ssh_cas where user_id = ${userId})`
      )
    )
  await tx
    .insert(sshServiceChoices)
    .select(
      tx
        .select({
          serviceId: sshKeyServices.serviceId,
          userId: sshKeys.userId,
          createdAt: sql`now()`.as("created_at"),
        })
        .from(sshKeyServices)
        .innerJoin(sshKeys, eq(sshKeys.id, sshKeyServices.keyId))
        .where(
          and(
            eq(sshKeyServices.serviceId, serviceId),
            eq(sshKeys.userId, userId)
          )
        )
        .limit(1)
    )
    .onConflictDoNothing()
  await tx
    .delete(sshKeyServices)
    .where(
      and(
        eq(sshKeyServices.serviceId, serviceId),
        sql`${sshKeyServices.keyId} in (select id from ssh_keys where user_id = ${userId})`
      )
    )
}

/** The line a machine puts in authorized_keys: the key and whose it is. */
const line = (key: { type: string; blob: string }, username: string) =>
  `${key.type} ${key.blob} ${username}`

// The one order of a member's keys: an import adds several in one statement
// with one created_at, so the id settles which is first. The page and the
// machine read must agree on the first key.
const oldestFirst = [asc(sshKeys.createdAt), asc(sshKeys.id)] as const

/** A key from OpenPGP past its day. It stays on the member's page, where a
 * newer copy of the same PGP key renews it, and is given to nobody. As the
 * first key of a member who never chose, it is not replaced by the next one:
 * a service never gets a key by default just because time passed. */
const expired = (key: { expiresAt: Date | null }) =>
  key.expiresAt !== null && key.expiresAt <= new Date()
const notExpired = sql`(${sshKeys.expiresAt} is null or ${sshKeys.expiresAt} > now())`

const machineInput = z.string().trim().max(60, "機器最多 60 字")
const descriptionInput = z.string().trim().max(200, "用途最多 200 字")
type KeyNotes = { label: string; machine?: string; description?: string }

async function addKeys(
  actor: Actor,
  keys: (ReadKey & KeyNotes)[],
  source: string
) {
  return db.transaction(async (tx) => {
    // One member's additions run one at a time, so the limit holds.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`ssh_keys:${actor.userId}`}))`
    )
    const fingerprints = keys.map((key) => key.fingerprint)
    await lockFingerprints(tx, fingerprints)
    const [ca] = await tx
      .select({ label: sshCas.label })
      .from(sshCas)
      .where(
        and(
          inArray(sshCas.fingerprint, fingerprints),
          isNotNull(sshCas.confirmedAt)
        )
      )
      .limit(1)
    // A CA's key as a login key would get in with no principal or address.
    if (ca) throw new Refusal("這把金鑰已登記成 CA，不能當登入金鑰")
    const [{ held }] = await tx
      .select({ held: count() })
      .from(sshKeys)
      .where(eq(sshKeys.userId, actor.userId))
    const added = keys.length
      ? await tx
          .insert(sshKeys)
          .values(
            keys.map((key) => ({
              userId: actor.userId,
              label: key.label,
              machine: key.machine || null,
              description: key.description || null,
              type: key.type,
              blob: key.blob,
              fingerprint: key.fingerprint,
              source,
              expiresAt: key.expiresAt ?? null,
            }))
          )
          .onConflictDoNothing()
          .returning({ id: sshKeys.id, fingerprint: sshKeys.fingerprint })
      : []
    if (held + added.length > MAX_KEYS)
      throw new Refusal(`最多 ${MAX_KEYS} 把金鑰`)
    // The same PGP key pasted again after its owner moved its day. A form
    // that cannot name a day leaves the one kept.
    const renewed = []
    for (const key of keys) {
      if (key.expiresAt === undefined) continue
      renewed.push(
        ...(await tx
          .update(sshKeys)
          .set({ expiresAt: key.expiresAt })
          .where(
            and(
              eq(sshKeys.userId, actor.userId),
              eq(sshKeys.fingerprint, key.fingerprint),
              sql`${sshKeys.expiresAt} is distinct from ${key.expiresAt}`
            )
          )
          .returning({ id: sshKeys.id, fingerprint: sshKeys.fingerprint }))
      )
    }
    for (const key of [...added, ...renewed])
      await record(tx, actor, {
        action: "add_key",
        userId: actor.userId,
        fingerprint: key.fingerprint,
      })
    return { added, renewed }
  })
}

export const listMySshKeys = defineAction({
  name: "list_my_ssh_keys",
  title: "我的 SSH 金鑰",
  description:
    "The signed-in member's SSH public keys (id, label, the machine that holds the private key, what the key is for, type, fingerprint, the public key line, where it came from, when it was added, expiresAt (the day a key from OpenPGP runs out, else null; an expired key is given to no service), and the slugs of the services that use it), the member's name and account username, and the services the member may use (slug, name, keyIds, the ids of the keys that service uses, keyId, the first of them, and takesCa, whether the member's own SSH CA works there: its machines read the list that carries CAs). A service uses the keys the member turned on with set_ssh_service_key. Until the member turns a key on or off for a service it uses their first key; after that it uses exactly the keys that are on, so keyIds can be empty and keyId null.",
  kind: "query",
  input: z.object({}),
  run: async (actor) => {
    const [[owner], keys, uses, chosen, services] = await Promise.all([
      db
        .select({ username: user.username, name: user.name })
        .from(user)
        .where(eq(user.id, actor.userId)),
      db
        .select()
        .from(sshKeys)
        .where(eq(sshKeys.userId, actor.userId))
        .orderBy(...oldestFirst),
      db
        .select({ keyId: sshKeyServices.keyId, slug: sshServices.slug })
        .from(sshKeyServices)
        .innerJoin(sshKeys, eq(sshKeys.id, sshKeyServices.keyId))
        .innerJoin(sshServices, eq(sshServices.id, sshKeyServices.serviceId))
        .where(eq(sshKeys.userId, actor.userId)),
      db
        .select({ slug: sshServices.slug })
        .from(sshServiceChoices)
        .innerJoin(sshServices, eq(sshServices.id, sshServiceChoices.serviceId))
        .where(eq(sshServiceChoices.userId, actor.userId)),
      db
        .select({
          slug: sshServices.slug,
          name: sshServices.name,
          takesCa: sql<boolean>`coalesce(${sshServices.listReadAt} > now() - make_interval(days => ${LIST_READ_DAYS}), false)`,
        })
        .from(sshServices)
        .leftJoin(
          sshServiceGrants,
          and(
            eq(sshServiceGrants.serviceId, sshServices.id),
            eq(sshServiceGrants.userId, actor.userId)
          )
        )
        .where(
          sql`${sshServices.open} or ${sshServiceGrants.userId} is not null`
        )
        .orderBy(asc(sshServices.name)),
    ])
    // A service uses the keys that are on for it; one the member never
    // chose for uses the first key. keys is oldest first, so keyIds comes
    // out in that order too.
    const used = services.map((service) => {
      const picked = new Set(
        uses.filter((use) => use.slug === service.slug).map((use) => use.keyId)
      )
      const chose =
        picked.size > 0 || chosen.some((one) => one.slug === service.slug)
      const keyIds = keys
        .filter(
          (key, index) =>
            (chose ? picked.has(key.id) : index === 0) && !expired(key)
        )
        .map((key) => key.id)
      // keyId is the first of keyIds, kept for clients written when a
      // service used one key.
      return { ...service, keyId: keyIds[0] ?? null, keyIds }
    })
    return {
      username: owner?.username ?? null,
      name: owner?.name ?? null,
      keys: keys.map((key) => ({
        id: key.id,
        label: key.label,
        machine: key.machine,
        description: key.description,
        type: key.type,
        fingerprint: key.fingerprint,
        publicKey: `${key.type} ${key.blob}`,
        source: key.source,
        createdAt: key.createdAt,
        expiresAt: key.expiresAt,
        expired: expired(key),
        services: used
          .filter((service) => service.keyIds.includes(key.id))
          .map((service) => service.slug),
      })),
      services: used,
    }
  },
})

export const listMemberSshKeys = defineAction({
  name: "list_member_ssh_keys",
  title: "成員的 SSH 公鑰",
  description:
    "Every SSH public key one lab member keeps on the portal, by their account username. keys is one authorized_keys line each (type, key, username); details says for each, in the same order, its label, the machine that holds the private key, what the member says it is for, its fingerprint and expiresAt, the day a key from OpenPGP runs out (else null). An expired key is left out. Use it to let a member into a machine you run, picking the key by machine and purpose. Fails when no member has that username.",
  kind: "query",
  input: z.object({ username: z.string().trim().min(1).max(64) }),
  run: async (_actor, { username }) => {
    const [member] = await db
      .select({ id: user.id, username: user.username, name: user.name })
      .from(user)
      .where(sql`lower(${user.username}) = ${username.toLowerCase()}`)
    if (!member?.username) throw new Refusal("找不到這個成員")
    const keys = await db
      .select({
        type: sshKeys.type,
        blob: sshKeys.blob,
        label: sshKeys.label,
        machine: sshKeys.machine,
        description: sshKeys.description,
        fingerprint: sshKeys.fingerprint,
        expiresAt: sshKeys.expiresAt,
      })
      .from(sshKeys)
      .where(and(eq(sshKeys.userId, member.id), notExpired))
      .orderBy(...oldestFirst)
    return {
      username: member.username,
      name: member.name,
      keys: keys.map((key) => line(key, member.username!)),
      details: keys.map((key) => ({
        label: key.label,
        machine: key.machine,
        description: key.description,
        fingerprint: key.fingerprint,
        expiresAt: key.expiresAt,
      })),
    }
  },
})

export const listSshKeyMembers = defineAction({
  name: "list_ssh_key_members",
  title: "有 SSH 公鑰的成員",
  description:
    "Every lab member who keeps SSH public keys on the portal, by name, each with their keys oldest first: line is one authorized_keys line (type, key, username), beside its label, the machine that holds the private key, what the member says it is for, and its fingerprint. An expired key is left out. Use it to find whose key to put on a machine you open for them; list_member_ssh_keys reads one member by username.",
  kind: "query",
  input: z.object({}),
  run: async () => {
    const rows = await db
      .select({
        username: user.username,
        name: user.name,
        type: sshKeys.type,
        blob: sshKeys.blob,
        label: sshKeys.label,
        machine: sshKeys.machine,
        description: sshKeys.description,
        fingerprint: sshKeys.fingerprint,
      })
      .from(sshKeys)
      .innerJoin(user, eq(user.id, sshKeys.userId))
      .where(notExpired)
      .orderBy(asc(user.name), asc(user.id), ...oldestFirst)
    const members: {
      username: string
      name: string
      keys: {
        line: string
        label: string
        machine: string | null
        description: string | null
        type: string
        fingerprint: string
      }[]
    }[] = []
    for (const row of rows) {
      // A key is served under the account's username; an account without
      // one has no line to give.
      if (!row.username) continue
      let member = members.at(-1)
      if (member?.username !== row.username) {
        member = { username: row.username, name: row.name, keys: [] }
        members.push(member)
      }
      member.keys.push({
        line: line(row, row.username),
        label: row.label,
        machine: row.machine,
        description: row.description,
        type: row.type,
        fingerprint: row.fingerprint,
      })
    }
    return { members }
  },
})

const publicKeyInput = z
  .string()
  .trim()
  .min(1, "請貼上公鑰")
  .max(MAX_KEY_TEXT, TOO_LONG)

const FORMATS =
  "one or more OpenSSH lines (ssh-ed25519, ssh-rsa of at least 2048 bits, ecdsa-sha2-* or a sk-* hardware key; blank lines and # comments are skipped), an armored OpenPGP public key (gpg --armor --export: its valid authentication subkey is taken, as gpg --export-ssh-key does), PEM (BEGIN PUBLIC KEY, BEGIN RSA PUBLIC KEY) or the SSH2 file PuTTYgen saves"

export const previewSshKeys = defineAction({
  name: "preview_ssh_keys",
  title: "檢查 SSH 公鑰",
  description: `Reads public key text without saving anything and returns the SSH keys in it: type, fingerprint, the OpenSSH line, its comment, expiresAt (an OpenPGP key's day, else null) and state: new, held (the member already has it) or renew (held, and this copy moves its expiry). choose is true when one OpenPGP key holds several valid authentication keys, newest first: pass the wanted fingerprint to add_ssh_key. Takes ${FORMATS}. Refuses with the cause and the fix. Never pass a private key.`,
  kind: "query",
  input: z.object({ public_key: publicKeyInput }),
  run: async (actor, input) => {
    const { keys, choose } = await readPublicKeys(input.public_key)
    const held = await db
      .select({
        fingerprint: sshKeys.fingerprint,
        expiresAt: sshKeys.expiresAt,
      })
      .from(sshKeys)
      .where(eq(sshKeys.userId, actor.userId))
    return {
      choose,
      keys: keys.map((key) => {
        const mine = held.find((one) => one.fingerprint === key.fingerprint)
        const moved =
          mine &&
          key.expiresAt !== undefined &&
          mine.expiresAt?.getTime() !== key.expiresAt?.getTime()
        const state: "new" | "held" | "renew" = !mine
          ? "new"
          : moved
            ? "renew"
            : "held"
        return {
          type: key.type,
          fingerprint: key.fingerprint,
          publicKey: `${key.type} ${key.blob}`,
          comment: key.comment,
          expiresAt: key.expiresAt ?? null,
          state,
        }
      }),
    }
  },
})

/** The keys of a paste that are to be added: the ones named, or all. */
function chosenKeys({ keys, choose }: ReadKeys, fingerprints?: string[]) {
  if (fingerprints?.length) {
    const wanted = new Set(fingerprints)
    const found = keys.filter((key) => wanted.has(key.fingerprint))
    if (found.length < wanted.size)
      throw new Refusal("貼上的內容裡沒有選的那把金鑰")
    return found
  }
  if (choose)
    throw new Refusal(
      `這把 PGP 金鑰有 ${keys.length} 把可用的驗證金鑰，請選 1 把：${keys.map((key) => key.fingerprint).join("、")}`
    )
  return keys
}

export const addSshKey = defineAction({
  name: "add_ssh_key",
  title: "新增 SSH 金鑰",
  description: `Adds SSH public keys to the signed-in member. public_key is ${FORMATS}. Every key in the text is added, or only those whose fingerprints are listed; an OpenPGP key with several valid authentication keys needs that choice, and the refusal lists them (preview_ssh_keys shows them first). An OpenPGP key's expiry is kept: after that day no service is given the key, and adding a newer copy of the same key moves the day. label defaults to each key's comment and is used only when one key is added; machine names the computer that holds the private key and description says what the key is for, both shown to members who read this member's keys. A member's first key is the one every service they may use reads, until set_ssh_service_key picks another for a service. Refuses a private key (never pass one), an SSH certificate, a line with authorized_keys options, a DSA or short RSA key, a revoked or expired OpenPGP key, and keys the member already has. Returns keys, the ones added, and renewed, the ones whose expiry moved; id and fingerprint are the first of them.`,
  kind: "mutation",
  input: z.object({
    public_key: publicKeyInput,
    fingerprints: z
      .array(z.string().trim().max(100))
      .max(MAX_READ_KEYS)
      .optional(),
    label: z.string().trim().max(60, "名稱最多 60 字").optional(),
    machine: machineInput.optional(),
    description: descriptionInput.optional(),
  }),
  run: async (actor, input) => {
    const keys = chosenKeys(
      await readPublicKeys(input.public_key),
      input.fingerprints
    )
    const { added, renewed } = await addKeys(
      actor,
      keys.map((key) => ({
        ...key,
        label: (
          (keys.length === 1 && input.label) ||
          key.comment ||
          key.type
        ).slice(0, 60),
        machine: input.machine,
        description: input.description,
      })),
      "paste"
    )
    const [first] = [...added, ...renewed]
    if (!first)
      throw new Refusal(
        keys.length > 1 ? "這些金鑰都已經加過了" : "這把金鑰已經加過了"
      )
    return {
      id: first.id,
      fingerprint: first.fingerprint,
      keys: added,
      renewed,
    }
  },
})

export const importSshKeys = defineAction({
  name: "import_ssh_keys",
  title: "匯入 SSH 金鑰",
  description:
    "Adds to the signed-in member the public keys a Git host lists for one of its accounts (https://<host>/<username>.keys): host is github, gitlab or winlab-gitlab. Keys the member already has are skipped, and so are ones the portal does not take (DSA, RSA under 2048 bits). Returns how many were added, how many the member already had (skipped) and how many were not taken (refused). Delete the ones not wanted with delete_ssh_key.",
  kind: "mutation",
  input: z.object({
    host: z.enum(keyHostIds),
    username: z.string().trim().regex(hostUsername, "帳號格式不對"),
  }),
  run: async (actor, { host, username }) => {
    const { keys: found, refused } = await hostedKeys(host, username)
    if (found.length === 0)
      throw new Refusal(
        refused
          ? `${keyHosts[host].label} 的 ${username} 只有太弱或不支援的公鑰`
          : `${keyHosts[host].label} 的 ${username} 沒有公鑰`
      )
    const label = `${keyHosts[host].label} ${username}`.slice(0, 60)
    const { added } = await addKeys(
      actor,
      found.map((key) => ({ ...key, label })),
      host
    )
    return {
      added: added.length,
      skipped: found.length - added.length,
      refused,
    }
  },
})

export const updateSshKey = defineAction({
  name: "update_ssh_key",
  title: "修改 SSH 金鑰的說明",
  description:
    "Changes what one of the signed-in member's SSH keys says about itself, by id (from list_my_ssh_keys): its label, the machine that holds the private key, and what the key is for. A field left out stays; an empty machine or description clears it. The key itself and the services it is used in do not change. Fails when the key is not the member's.",
  kind: "mutation",
  input: z.object({
    id: z.uuid(),
    label: z
      .string()
      .trim()
      .min(1, "請填名稱")
      .max(60, "名稱最多 60 字")
      .optional(),
    machine: machineInput.optional(),
    description: descriptionInput.optional(),
  }),
  run: async (actor, { id, label, machine, description }) => {
    const [updated] = await db
      .update(sshKeys)
      .set({
        // Never an empty set: an update with nothing to change still
        // answers whether the key is the member's.
        id,
        ...(label !== undefined && { label }),
        ...(machine !== undefined && { machine: machine || null }),
        ...(description !== undefined && {
          description: description || null,
        }),
      })
      .where(and(eq(sshKeys.id, id), eq(sshKeys.userId, actor.userId)))
      .returning({ id: sshKeys.id })
    if (!updated) throw new Refusal("找不到這把金鑰")
    return { updated: true }
  },
})

export const deleteSshKey = defineAction({
  name: "delete_ssh_key",
  title: "刪除 SSH 金鑰",
  description:
    "Deletes one of the signed-in member's SSH keys by id (from list_my_ssh_keys). Every service stops serving it on its next read. Fails when the key is not the member's.",
  kind: "mutation",
  confirm: true,
  idempotent: true,
  input: z.object({ id: z.uuid() }),
  run: async (actor, { id }) =>
    db.transaction(async (tx) => {
      await lockKeys(tx, actor.userId)
      // A key on for a service means the member chose for it. Code before
      // ssh_service_choices left such keys without a choice row; write it
      // now, or deleting the key would hand the service the member's first
      // key, which they never turned on for it.
      await tx
        .insert(sshServiceChoices)
        .select(
          tx
            .select({
              serviceId: sshKeyServices.serviceId,
              userId: sshKeys.userId,
              createdAt: sql`now()`.as("created_at"),
            })
            .from(sshKeyServices)
            .innerJoin(sshKeys, eq(sshKeys.id, sshKeyServices.keyId))
            .where(and(eq(sshKeys.id, id), eq(sshKeys.userId, actor.userId)))
        )
        .onConflictDoNothing()
      const [deleted] = await tx
        .delete(sshKeys)
        .where(and(eq(sshKeys.id, id), eq(sshKeys.userId, actor.userId)))
        .returning({ fingerprint: sshKeys.fingerprint })
      if (!deleted) throw new Refusal("找不到這把金鑰")
      await record(tx, actor, {
        action: "delete_key",
        userId: actor.userId,
        fingerprint: deleted.fingerprint,
      })
      return { deleted: true }
    }),
})

export const setSshServiceKey = defineAction({
  name: "set_ssh_service_key",
  title: "設定服務用不用這把金鑰",
  description:
    "Turns one of the signed-in member's SSH keys on or off for a service: service is a slug from list_my_ssh_keys' services, id one of the member's keys, used true (the default) to let the service's machines accept it and false to stop. A service can use several keys, one for each machine the member logs in from; its machines read the change on their next read. A service that was only using the member's first key by default keeps it when another key is turned on. Once a member has turned a key on or off, the service uses exactly the keys that are on: turning the last one off, or deleting it, leaves the service with none of the member's keys until one is turned on again. Fails for a service the member may not use, a key that is not the member's, or turning on an expired key. Returns keyIds, the keys the service uses now.",
  kind: "mutation",
  input: z.object({
    service: z.string().trim().min(1).max(32),
    id: z.uuid(),
    used: z.boolean().default(true),
  }),
  run: async (actor, { id, service: slug, used }) =>
    db.transaction(async (tx) => {
      // A member's key changes run one at a time: the keys read below are
      // the keys this change is decided on, whatever another tab is doing.
      await lockKeys(tx, actor.userId)
      const mine = await tx
        .select({
          id: sshKeys.id,
          fingerprint: sshKeys.fingerprint,
          expiresAt: sshKeys.expiresAt,
        })
        .from(sshKeys)
        .where(eq(sshKeys.userId, actor.userId))
        .orderBy(...oldestFirst)
      const key = mine.find((one) => one.id === id)
      if (!key) throw new Refusal("找不到這把金鑰")
      if (used && expired(key))
        throw new Refusal("這把金鑰過期了，延長後重新貼上 PGP 公鑰")
      const [service] = await tx
        .select({
          id: sshServices.id,
          open: sshServices.open,
          granted: sshServiceGrants.userId,
        })
        .from(sshServices)
        .leftJoin(
          sshServiceGrants,
          and(
            eq(sshServiceGrants.serviceId, sshServices.id),
            eq(sshServiceGrants.userId, actor.userId)
          )
        )
        .where(eq(sshServices.slug, slug))
      // A service the member may not use reads the same as one that does
      // not exist.
      if (!service || !(service.open || service.granted))
        throw new Refusal("你不能用這個服務")
      const rows = await tx
        .select({ keyId: sshKeyServices.keyId })
        .from(sshKeyServices)
        .where(
          and(
            eq(sshKeyServices.serviceId, service.id),
            inArray(
              sshKeyServices.keyId,
              mine.map((one) => one.id)
            )
          )
        )
      const picked = new Set(rows.map((row) => row.keyId))
      const chose = await tx
        .insert(sshServiceChoices)
        .values({ serviceId: service.id, userId: actor.userId })
        .onConflictDoNothing()
        .returning({ userId: sshServiceChoices.userId })
      // Until now the service used the first key by default. Write that
      // down before changing anything, so turning a second key on adds to
      // the first instead of replacing it. The row is a key the service
      // reads, so it is recorded like any other use_key.
      if (chose.length > 0 && picked.size === 0) {
        await tx
          .insert(sshKeyServices)
          .values({ keyId: mine[0].id, serviceId: service.id })
        picked.add(mine[0].id)
        await record(tx, actor, {
          action: "use_key",
          userId: actor.userId,
          service: slug,
          fingerprint: mine[0].fingerprint,
        })
      }
      if (used && !picked.has(id)) {
        await tx
          .insert(sshKeyServices)
          .values({ keyId: id, serviceId: service.id })
        picked.add(id)
        await record(tx, actor, {
          action: "use_key",
          userId: actor.userId,
          service: slug,
          fingerprint: key.fingerprint,
        })
      }
      if (!used && picked.has(id)) {
        await tx
          .delete(sshKeyServices)
          .where(
            and(
              eq(sshKeyServices.serviceId, service.id),
              eq(sshKeyServices.keyId, id)
            )
          )
        picked.delete(id)
        await record(tx, actor, {
          action: "unuse_key",
          userId: actor.userId,
          service: slug,
          fingerprint: key.fingerprint,
        })
      }
      return {
        service: slug,
        keyIds: mine
          .filter((one) => picked.has(one.id) && !expired(one))
          .map((one) => one.id),
      }
    }),
})

export const listSshServices = defineAction({
  name: "list_ssh_services",
  title: "SSH 服務",
  description:
    "Portal admins only: every service that reads members' SSH keys, with id, slug, name, whether it is open to every current lab member, the first characters of its read key, when a machine last read it, and the members granted (for a service that is not open). Never the read key itself.",
  kind: "query",
  admin: "portal",
  input: z.object({}),
  run: async () => {
    const [services, grants] = await Promise.all([
      db.select().from(sshServices).orderBy(asc(sshServices.name)),
      db
        .select({
          serviceId: sshServiceGrants.serviceId,
          userId: user.id,
          name: user.name,
        })
        .from(sshServiceGrants)
        .innerJoin(user, eq(user.id, sshServiceGrants.userId))
        .orderBy(asc(user.name)),
    ])
    return {
      services: services.map((service) => ({
        id: service.id,
        slug: service.slug,
        name: service.name,
        open: service.open,
        prefix: service.prefix,
        createdAt: service.createdAt,
        lastReadAt: service.lastReadAt,
        grants: grants
          .filter((grant) => grant.serviceId === service.id)
          .map(({ userId, name }) => ({ userId, name })),
      })),
    }
  },
})

export const createSshService = defineAction({
  name: "create_ssh_service",
  title: "建立 SSH 服務",
  description:
    "Portal admins only: makes a service that reads members' SSH keys (a jump host, a platform) and returns its read key once; only the hash is kept. slug is its name in the URL its machines read. open true lets every current lab member use it; false only the members granted.",
  kind: "mutation",
  admin: "portal",
  mcpExcludedBecause:
    "the read key is shown once and lets a machine read who may log in; an admin makes it on /keys/services so it never passes through an agent's context",
  input: z.object({
    slug: z
      .string()
      .trim()
      .regex(/^[a-z0-9][a-z0-9-]{0,31}$/, "代號只能用小寫英數與連字號"),
    name: z.string().trim().min(1, "請填名稱").max(60, "名稱最多 60 字"),
    open: z.boolean(),
  }),
  run: async (actor, { slug, name, open }) =>
    db.transaction(async (tx) => {
      const { token, tokenHash, prefix } = newToken()
      const [created] = await tx
        .insert(sshServices)
        .values({
          slug,
          name,
          open,
          tokenHash,
          prefix,
          createdBy: actor.userId,
        })
        .onConflictDoNothing({ target: sshServices.slug })
        .returning({ id: sshServices.id })
      if (!created) throw new Refusal("這個代號已經有服務在用")
      await record(tx, actor, { action: "create_service", service: slug })
      return { id: created.id, slug, token }
    }),
})

export const rotateSshServiceKey = defineAction({
  name: "rotate_ssh_service_key",
  title: "重發 SSH 服務的讀取金鑰",
  description:
    "Portal admins only: replaces a service's read key and returns the new one once. The old key stops working at once, so its machines read nothing until they hold the new one.",
  kind: "mutation",
  admin: "portal",
  mcpExcludedBecause:
    "the read key is shown once; an admin replaces it on /keys/services so it never passes through an agent's context",
  input: z.object({ id: z.uuid() }),
  run: async (actor, { id }) =>
    db.transaction(async (tx) => {
      const { token, tokenHash, prefix } = newToken()
      const [service] = await tx
        .update(sshServices)
        .set({ tokenHash, prefix, lastReadAt: null })
        .where(eq(sshServices.id, id))
        .returning({ slug: sshServices.slug })
      if (!service) throw new Refusal("找不到這個服務")
      await record(tx, actor, {
        action: "rotate_service",
        service: service.slug,
      })
      return { slug: service.slug, token }
    }),
})

export const deleteSshService = defineAction({
  name: "delete_ssh_service",
  title: "刪除 SSH 服務",
  description:
    "Portal admins only: deletes a service by id, with its grants and every key's use of it. Its read key stops working at once. Members' keys themselves stay.",
  kind: "mutation",
  confirm: true,
  idempotent: true,
  admin: "portal",
  input: z.object({ id: z.uuid() }),
  run: async (actor, { id }) =>
    db.transaction(async (tx) => {
      const [service] = await tx
        .delete(sshServices)
        .where(eq(sshServices.id, id))
        .returning({ slug: sshServices.slug })
      if (!service) throw new Refusal("找不到這個服務")
      await record(tx, actor, {
        action: "delete_service",
        service: service.slug,
      })
      return { deleted: true }
    }),
})

export const grantSshService = defineAction({
  name: "grant_ssh_service",
  title: "讓成員使用 SSH 服務",
  description:
    "Portal admins only: lets one member (user_id from list_members) use a service that is not open, so they can put their keys in it. Fails for an open service, which every current lab member already uses.",
  kind: "mutation",
  admin: "portal",
  input: z.object({ id: z.uuid(), user_id: z.uuid() }),
  run: async (actor, { id, user_id }) =>
    db.transaction(async (tx) => {
      await lockKeys(tx, user_id)
      const [service] = await tx
        .select({ slug: sshServices.slug, open: sshServices.open })
        .from(sshServices)
        .where(eq(sshServices.id, id))
      if (!service) throw new Refusal("找不到這個服務")
      if (service.open) throw new Refusal("這個服務所有成員都能用")
      const [member] = await tx
        .select({ id: user.id })
        .from(user)
        .where(eq(user.id, user_id))
      if (!member) throw new Refusal("找不到這個成員")
      const granted = await tx
        .insert(sshServiceGrants)
        .values({ serviceId: id, userId: user_id, grantedBy: actor.userId })
        .onConflictDoNothing()
        .returning({ userId: sshServiceGrants.userId })
      if (granted.length) {
        // A grant starts with none of the member's keys in the service: a
        // key put in while an earlier grant was being taken away would
        // otherwise come back with this one. A member who chose before
        // stays chosen, so a key they turned off does not come back as the
        // default either: they turn one on again themselves.
        await clearServiceKeys(tx, id, user_id)
        await record(tx, actor, {
          action: "grant",
          userId: user_id,
          service: service.slug,
        })
      }
      return { granted: true }
    }),
})

export const revokeSshServiceGrant = defineAction({
  name: "revoke_ssh_service_grant",
  title: "收回成員的 SSH 服務",
  description:
    "Portal admins only: takes a service away from one member. Their keys leave the service with the grant, and its machines stop accepting them on their next read. Fails when the member holds no grant.",
  kind: "mutation",
  idempotent: true,
  admin: "portal",
  input: z.object({ id: z.uuid(), user_id: z.uuid() }),
  run: async (actor, { id, user_id }) =>
    db.transaction(async (tx) => {
      await lockKeys(tx, user_id)
      const [revoked] = await tx
        .delete(sshServiceGrants)
        .where(
          and(
            eq(sshServiceGrants.serviceId, id),
            eq(sshServiceGrants.userId, user_id)
          )
        )
        .returning({ serviceId: sshServiceGrants.serviceId })
      if (!revoked) throw new Refusal("這個成員沒有這個服務")
      // Their keys leave with the grant, and they stay chosen: a new grant
      // starts with none of their keys, not their first key.
      await clearServiceKeys(tx, id, user_id)
      const [service] = await tx
        .select({ slug: sshServices.slug })
        .from(sshServices)
        .where(eq(sshServices.id, id))
      await record(tx, actor, {
        action: "revoke",
        userId: user_id,
        service: service?.slug,
      })
      return { revoked: true }
    }),
})

export const listSshKeyChanges = defineAction({
  name: "list_ssh_key_changes",
  title: "SSH 金鑰異動紀錄",
  description:
    "Portal admins only: the last 200 changes to who can log in where, newest first: when, who did it, the action (add_key, delete_key, use_key, unuse_key, create_service, delete_service, rotate_service, grant, revoke; for a member's own SSH CA request_ca, an agent asked and it waits, add_ca, change_ca, restore_ca, delete_ca), the member it is about, the service slug, the key fingerprint and, for a CA, detail: the principals, addresses and services it was given. A CA's date moving on by itself is not recorded.",
  kind: "query",
  admin: "portal",
  input: z.object({}),
  run: async () => {
    const actor = alias(user, "actor")
    const changes = await db
      .select({
        at: sshKeyChanges.at,
        actor: actor.name,
        action: sshKeyChanges.action,
        member: user.name,
        service: sshKeyChanges.service,
        fingerprint: sshKeyChanges.fingerprint,
        detail: sshKeyChanges.detail,
      })
      .from(sshKeyChanges)
      .leftJoin(actor, eq(actor.id, sshKeyChanges.actorId))
      .leftJoin(user, eq(user.id, sshKeyChanges.userId))
      .orderBy(desc(sshKeyChanges.at))
      .limit(200)
    return { changes }
  },
})

/** The service a read key belongs to, when it is the one named. wholeList:
 * this read is of the text list of every member. */
async function serviceOf(
  token: string,
  slug: string,
  wholeList = false
): Promise<{ refused: 401 | 403 } | { id: string; open: boolean }> {
  if (!SERVICE_TOKEN.test(token)) return { refused: 401 }
  const [service] = await db
    .update(sshServices)
    .set({
      lastReadAt: sql`now()`,
      ...(wholeList && { listReadAt: sql`now()` }),
    })
    .where(eq(sshServices.tokenHash, hash(token)))
    .returning({
      id: sshServices.id,
      slug: sshServices.slug,
      open: sshServices.open,
    })
  if (!service) return { refused: 401 }
  if (service.slug !== slug) return { refused: 403 }
  return { id: service.id, open: service.open }
}

/** Which agent a handle names now, for a service that writes agent:<handle>
 * on a machine (issue 826). A handle is free again once its owner's account
 * is deleted, so the service keeps the id and drops the name when the id is
 * gone or another one. Says nothing about what the agent may do. */
export async function readServiceAgent(
  token: string,
  slug: string,
  handle: string
): Promise<
  | { refused: 401 | 403 }
  | { agent: { id: string; handle: string; disabled: boolean } | null }
> {
  const service = await serviceOf(token, slug)
  if ("refused" in service) return service
  const [agent] = await db
    .select({
      id: agents.id,
      handle: agents.handle,
      disabledAt: agents.disabledAt,
    })
    .from(agents)
    .where(eq(agents.handle, handle))
  return {
    agent: agent
      ? { id: agent.id, handle: agent.handle, disabled: !!agent.disabledAt }
      : null,
  }
}

/**
 * What a service's machines read: each member allowed in, with the keys
 * they turned on for the service. A member who never chose is read their
 * first key; one who chose and has none on is left out.
 * Not an action: the caller is a machine holding
 * the service's read key, with no session.
 *
 * Who is allowed is asked of Keycloak on every read (its directory is
 * cached for 10 minutes): the account must be enabled and a person; an open
 * service takes current lab members (not alumni), any other only the
 * members granted. When Keycloak gives no answer, the list read last for
 * the same service stands in for up to 10 minutes (lastGoodOr); with none
 * that recent it throws, so a machine keeps its own copy instead of an
 * empty one.
 *
 * certified names every member allowed in, keys or not, for the lab CA line
 * of the every-member list: a certificate carries the member's username, so
 * a member taken out of the service is refused at the next login even with
 * a certificate signed before. agents names the agents (agent:<handle>)
 * whose owner turned the service on for them and is a current member the
 * service lets in: a disabled agent is out the same way. authorities are
 * the lines of the members' own CAs, for the every-member list only. They
 * are read from the database every time, never from the last good list, so
 * one removed or expired is gone at the next read even while Keycloak is
 * down. text says the answer goes out as authorized_keys text: only then do
 * the CA lines reach the machine, which is what listReadAt records.
 */
export async function readServiceKeys(
  token: string,
  slug: string,
  username?: string,
  text = false
): Promise<{ refused: 401 | 403 } | (ServiceList & { authorities: string[] })> {
  const service = await serviceOf(token, slug, text && !username)
  if ("refused" in service) return service
  const list = await lastGoodOr(
    `${service.id}\n${username?.toLowerCase() ?? ""}`,
    () => listServiceKeys(service, username)
  )
  // A list that stands in for a fresh one may hold a key that has run out
  // since it was read.
  const now = new Date()
  const ended = (key: string) => (list.expiring?.get(key) ?? Infinity) <= now
  return {
    ...list,
    members: list.members
      .map((one) => ({ ...one, keys: one.keys.filter((key) => !ended(key)) }))
      .filter((one) => one.keys.length > 0),
    authorities: await memberCaLines(service.id, list.admitted),
  }
}

type ServiceList = {
  members: { username: string; keys: string[] }[]
  certified: string[]
  agents: string[]
  /** The accounts behind certified. */
  admitted: { sub: string; name: string }[]
  /** The lines of keys that run out, and when. */
  expiring?: Map<string, Date>
}

/** How long a list read once stands in while Keycloak gives no answer:
 * the same 10 minutes the directory cache already allows. */
const LAST_GOOD_MS = 10 * 60_000
/** With a last good list in hand, wait this long for a fresh one. */
const READ_BUDGET_MS = 8_000
const lastGood = new Map<string, { at: number; list: ServiceList }>()

/**
 * The fresh list, or, when Keycloak gives no answer within the budget, the
 * list last read for the same service and member, if it is at most
 * LAST_GOOD_MS old. Only a missing answer falls back: a member Keycloak
 * reports disabled, gone or alumni comes from a read that succeeded, so they
 * are out at once. With no recent list the error goes on, as before.
 */
export async function lastGoodOr(
  key: string,
  read: () => Promise<ServiceList>,
  budgetMs = READ_BUDGET_MS
): Promise<ServiceList> {
  const fresh = read().then((list) => {
    lastGood.set(key, { at: Date.now(), list })
    return list
  })
  const kept = lastGood.get(key)
  if (!kept || Date.now() - kept.at > LAST_GOOD_MS) return fresh
  // The read goes on after a fallback and still refreshes the copy.
  fresh.catch(() => {})
  let timer: ReturnType<typeof setTimeout> | undefined
  const budget = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error("service keys read over budget")),
      budgetMs
    )
  })
  try {
    return await Promise.race([fresh, budget])
  } catch {
    // Seen on the route's span, not as an ERROR: the machine got a
    // correct list, so there is nothing to alert on.
    setSpanAttributes({
      "ssh.keys.fallback": true,
      "ssh.keys.age_s": Math.round((Date.now() - kept.at) / 1000),
    })
    return kept.list
  } finally {
    clearTimeout(timer)
  }
}

async function listServiceKeys(
  service: { id: string; open: boolean },
  username?: string
): Promise<ServiceList> {
  const [rows, accounts, directory, grants] = await Promise.all([
    db
      .select({
        sub: account.accountId,
        type: sshKeys.type,
        blob: sshKeys.blob,
        expiresAt: sshKeys.expiresAt,
        pickedAt: sshKeyServices.createdAt,
        chosenAt: sshServiceChoices.createdAt,
        granted: sshServiceGrants.userId,
      })
      .from(sshKeys)
      .innerJoin(
        account,
        and(
          eq(account.userId, sshKeys.userId),
          eq(account.providerId, "keycloak")
        )
      )
      .leftJoin(
        sshKeyServices,
        and(
          eq(sshKeyServices.keyId, sshKeys.id),
          eq(sshKeyServices.serviceId, service.id)
        )
      )
      .leftJoin(
        sshServiceChoices,
        and(
          eq(sshServiceChoices.serviceId, service.id),
          eq(sshServiceChoices.userId, sshKeys.userId)
        )
      )
      .leftJoin(
        sshServiceGrants,
        and(
          eq(sshServiceGrants.serviceId, service.id),
          eq(sshServiceGrants.userId, sshKeys.userId)
        )
      )
      .orderBy(...oldestFirst),
    realmAccounts(),
    labDirectory(),
    db
      .select({ sub: account.accountId })
      .from(sshServiceGrants)
      .innerJoin(
        account,
        and(
          eq(account.userId, sshServiceGrants.userId),
          eq(account.providerId, "keycloak")
        )
      )
      .where(eq(sshServiceGrants.serviceId, service.id)),
  ])
  const granted = new Set(grants.map((g) => g.sub))
  // Only the every-member list carries the certificate line.
  const candidates = username
    ? []
    : accounts.filter(({ id, username: name }) => {
        const status = directory.get(id)?.status
        return (
          (service.open ? !!status && status !== "alumni" : granted.has(id)) &&
          CERTIFIED_NAME.test(name.toLowerCase()) &&
          name.toLowerCase() !== RESERVED_NAME
        )
      })
  // The cached lists only propose; each member on the line is confirmed
  // live, so a member disabled or moved to alumni is out at the next read.
  // Keycloak being unreachable throws, like the rest of this read.
  const confirmed = await mapLimit(candidates, 8, async (candidate) => {
    const live = await findKeycloakUser(candidate.id)
    if (live?.enabled !== true) return null
    if (live.username.toLowerCase() !== candidate.username.toLowerCase())
      return null
    const paths = await getKeycloakUserGroupPaths(candidate.id)
    if (paths.some((path) => path === "/system" || path.startsWith("/system/")))
      return null
    const current = paths.some((path) => {
      const status = LAB_STATUS_GROUP.exec(path)?.[1]
      return (
        !!status && status !== "alumni" && labStatusOf([status]) !== undefined
      )
    })
    return !service.open || current
      ? { sub: candidate.id, name: candidate.username.toLowerCase(), current }
      : null
  })
  const admitted = confirmed.filter((one) => one !== null)
  const certified = admitted.map((one) => one.name).sort()
  const agentNames = username
    ? []
    : await agentPrincipals(
        service.id,
        admitted.filter((one) => one.current).map((one) => one.sub)
      )
  const usernames = new Map(
    accounts.map(({ id, username }) => [id, username.toLowerCase()])
  )
  const wanted = username?.toLowerCase()
  // Rows come oldest key first, so a member's first row is their first key
  // and the keys that are on keep that order. A member who chose is read
  // exactly those keys; one who has none on is left out.
  const members = new Map<
    string,
    { first: string | null; chose: boolean; picked: string[] }
  >()
  const expiring = new Map<string, Date>()
  for (const row of rows) {
    const name = usernames.get(row.sub)
    if (!name || (wanted && name !== wanted)) continue
    const status = directory.get(row.sub)?.status
    const allowed = service.open
      ? !!status && status !== "alumni"
      : !!row.granted
    if (!allowed) continue
    const member = members.get(name) ?? {
      first: expired(row) ? null : line(row, name),
      chose: !!row.chosenAt,
      picked: [],
    }
    // An expired key that is on still means the member chose.
    if (row.pickedAt) member.chose = true
    if (row.pickedAt && !expired(row)) member.picked.push(line(row, name))
    if (row.expiresAt) expiring.set(line(row, name), row.expiresAt)
    members.set(name, member)
  }
  return {
    members: [...members]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([username, { first, chose, picked }]) => ({
        username,
        keys: chose ? picked : first ? [first] : [],
      }))
      .filter((member) => member.keys.length > 0),
    certified,
    agents: agentNames,
    admitted,
    expiring,
  }
}

/** The lines of these members' own CAs that are on for the service now. */
async function memberCaLines(
  serviceId: string,
  admitted: ServiceList["admitted"]
) {
  if (admitted.length === 0) return []
  const names = new Map(admitted.map(({ sub, name }) => [sub, name]))
  const rows = await db
    .select({
      sub: account.accountId,
      type: sshCas.type,
      blob: sshCas.blob,
      principals: sshCas.principals,
      sourceAddresses: sshCas.sourceAddresses,
    })
    .from(sshCaServices)
    .innerJoin(sshCas, eq(sshCas.id, sshCaServices.caId))
    .innerJoin(
      account,
      and(eq(account.userId, sshCas.userId), eq(account.providerId, "keycloak"))
    )
    .where(
      and(
        eq(sshCaServices.serviceId, serviceId),
        isNotNull(sshCas.confirmedAt),
        gt(sshCas.expiresAt, sql`now()`),
        inArray(account.accountId, [...names.keys()])
      )
    )
    .orderBy(asc(sshCas.fingerprint))
  return rows.flatMap(
    (row) => memberCaLine({ ...row, username: names.get(row.sub)! }) ?? []
  )
}

/** The agents of these owners that are on for the service. */
async function agentPrincipals(serviceId: string, owners: string[]) {
  if (owners.length === 0) return []
  const rows = await db
    .select({ handle: agents.handle })
    .from(agentSshServices)
    .innerJoin(agentSsh, eq(agentSsh.agentId, agentSshServices.agentId))
    .innerJoin(agents, eq(agents.id, agentSshServices.agentId))
    .innerJoin(
      account,
      and(
        eq(account.userId, agents.ownerId),
        eq(account.providerId, "keycloak")
      )
    )
    .where(
      and(
        eq(agentSshServices.serviceId, serviceId),
        eq(agentSsh.enabled, true),
        isNull(agents.disabledAt),
        inArray(account.accountId, owners)
      )
    )
    .orderBy(asc(agents.handle))
  return rows.map((row) => agentPrincipal(row.handle))
}

/** A username that can stand in an authorized_keys principals="" list. */
const CERTIFIED_NAME = /^[a-z0-9][a-z0-9._-]{0,63}$/

/** The principal of every member's `--add-user` certificate: never a member. */
const RESERVED_NAME = "add-user-disabled"

/** map with at most `limit` calls running at once, results in input order. */
async function mapLimit<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>
) {
  const results: R[] = new Array(items.length)
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++
        results[i] = await fn(items[i])
      }
    })
  )
  return results
}

/**
 * The service principals for a member's SSH certificate, asked by the lab CA
 * (ca.winlab.tw) through its webhook while it signs. Not an action: the
 * caller is the CA, which cannot authenticate itself (step-ca loads no
 * webhook secret from its config), and the email comes from the request the
 * member sent. The answer carries a hash of the Keycloak account id it
 * found; the CA refuses unless it matches the member's signed token, so a
 * stale or wrong email lookup signs nothing.
 *
 * Same rule as readServiceKeys: the account must be enabled and a person;
 * an open service takes current lab members (not alumni), any other only
 * the members granted. Keys play no part: a certificate replaces them. An
 * account allowed in no service gets a certificate only as a current lab
 * member. Keycloak being unreachable throws, so the CA signs nothing.
 *
 * The email finds the account in the 10-minute cache; the account and its
 * groups are then read live, for every caller: a disabled or deleted
 * account, a changed email or username, a /system account or a member who
 * just left gets nothing at once, whether or not the caller is recognized
 * as the CA. Only with forCA do a current member's Keycloak groups
 * /winlab-projects/<name> come back as projects: anyone else could ask
 * which projects an email is in.
 */
export async function readCertificatePrincipals(
  email: string,
  { forCA = false }: { forCA?: boolean } = {}
): Promise<
  | { member: false }
  | {
      member: true
      subject: string
      username: string
      services: string[]
      projects: string[]
    }
> {
  const wanted = email.toLowerCase()
  const accounts = await realmAccounts()
  const matches = accounts.filter((a) => a.email?.toLowerCase() === wanted)
  if (matches.length !== 1) return { member: false }
  const [{ id: sub, username }] = matches
  // Read live, never from the cache: this answer may sign a certificate.
  const live = await livePerson(sub)
  if (
    !live ||
    live.email !== wanted ||
    live.username !== username.toLowerCase()
  )
    return { member: false }
  const { current, paths } = live
  const [member] = await db
    .select({ userId: account.userId })
    .from(account)
    .where(and(eq(account.accountId, sub), eq(account.providerId, "keycloak")))
  const services = await servicesOf(member?.userId ?? null, current)
  if (!current && services.length === 0) return { member: false }
  // Carrel project tenants: a current member of /winlab-projects/<name> may
  // log in to that project's machines; only the CA learns them. Names
  // outside the CA's pattern are left out rather than passed on.
  const projects =
    current && forCA
      ? paths.flatMap((path) => {
          const name = PROJECT_GROUP.exec(path)?.[1]
          return name ? [name] : []
        })
      : []
  return {
    member: true,
    subject: createHash("sha256").update(sub).digest("hex"),
    username: live.username,
    services,
    projects: [...new Set(projects)].sort(),
  }
}

/** An enabled person's account as Keycloak has it now, never from a cache;
 * null when it is disabled, gone or a /system account. */
async function livePerson(sub: string) {
  // The account first, so a deleted one is a plain no, not a 503.
  const live = await findKeycloakUser(sub)
  if (live?.enabled !== true) return null
  const paths = await getKeycloakUserGroupPaths(sub)
  if (paths.some((path) => path === "/system" || path.startsWith("/system/")))
    return null
  // The same status labDirectory gives: alumni wins over a current group.
  const status = labStatusOf(
    paths.flatMap((path) => LAB_STATUS_GROUP.exec(path)?.[1] ?? [])
  )
  return {
    username: live.username.toLowerCase(),
    email: live.email?.toLowerCase(),
    current: !!status && status !== "alumni",
    paths,
  }
}

/** The slugs of the services a member may use now: the open ones for a
 * current member, and the ones they were granted. */
async function servicesOf(userId: string | null, current: boolean) {
  const granted = sql`${sshServiceGrants.userId} is not null`
  const rows = await db
    .select({ slug: sshServices.slug })
    .from(sshServices)
    .leftJoin(
      sshServiceGrants,
      and(
        eq(sshServiceGrants.serviceId, sshServices.id),
        eq(sshServiceGrants.userId, userId ?? sql`null`)
      )
    )
    .where(current ? sql`${sshServices.open} or ${granted}` : granted)
    .orderBy(asc(sshServices.slug))
  return rows.map((row) => row.slug)
}

/** For an agent's certificate (lib/actions/agent-ssh.ts): its owner's
 * username and services, read live; null unless the owner is a current lab
 * member now. Keycloak being unreachable throws. */
export async function currentOwner(userId: string) {
  const [link] = await db
    .select({ sub: account.accountId })
    .from(account)
    .where(and(eq(account.userId, userId), eq(account.providerId, "keycloak")))
  const live = link ? await livePerson(link.sub) : null
  if (!live?.current || !CERTIFIED_NAME.test(live.username)) return null
  return { username: live.username, services: await servicesOf(userId, true) }
}

const PROJECT_GROUP = /^\/winlab-projects\/([a-z0-9][a-z0-9-]{0,62})$/
const LAB_STATUS_GROUP = /^\/lab-member\/([a-z]+)$/
