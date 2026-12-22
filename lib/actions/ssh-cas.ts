import {
  and,
  asc,
  eq,
  exists,
  gt,
  inArray,
  isNotNull,
  isNull,
  lt,
  ne,
  sql,
} from "drizzle-orm"
import { z } from "zod"

import { type Actor, defineAction, Refusal } from "@/lib/actions/define"
import {
  currentOwner,
  listMySshKeys,
  lockFingerprints,
  lockKeys,
  record,
  type Tx,
} from "@/lib/actions/keys"
import { queueMail } from "@/lib/actions/mail"
import { db } from "@/lib/db"
import {
  sshCas,
  sshCaServices,
  sshKeys,
  sshServices,
  user,
} from "@/lib/db/schema"
import { realmAccounts } from "@/lib/keycloak"
import { mailBody } from "@/lib/mail-body"
import { emitErrorLog } from "@/lib/otel"
import {
  CA_DAYS,
  looksLike,
  MAX_PRINCIPALS,
  MAX_SOURCES,
  readCaKey,
  readPrincipal,
  readSource,
} from "@/lib/ssh-ca"

// A member's own SSH CA (issue 838): certificates it signs log in to the
// services the member picked, as the member's own key does, but only with
// the principals and from the addresses on record. Which lines a machine
// reads is in readServiceKeys.
//
// Only the member can let one in, on the page: a registration from an MCP
// client or an API waits until they confirm it there. It lasts CA_DAYS from
// the last time they used the portal in a browser (renewSshCas).

const MAX_CAS = 5
const REMIND_DAYS = 7
const HOUR_MS = 60 * 60_000

/** The member at the page, not a program acting for them. */
const onPage = (actor: Actor) =>
  actor.via === "web" && !actor.agent && !actor.tokenId && !actor.service

const inDays = (days: number) => sql`now() + make_interval(days => ${days})`

type Ca = typeof sshCas.$inferSelect

const scope = (ca: Ca, services: string[]) =>
  `principals=${ca.principals.join(",")} from=${ca.sourceAddresses.join(",")} services=${services.join(",")}`

export const listMySshCas = defineAction({
  name: "list_my_ssh_cas",
  title: "我的 SSH CA",
  description: `The signed-in member's own SSH CAs: id, label, description, type, fingerprint, the public key line, the principals and source addresses its certificates are limited to, the slugs of the services it works in, status, when it was registered and expires_at. status is active; waiting (an agent registered or changed it and the member has not confirmed it on https://portal.winlab.tw/keys/certificates; machines do not accept it); or expired (the member did not use the portal in a browser for ${CA_DAYS} days; they restore it on the same page). While active, expires_at moves to ${CA_DAYS} days ahead whenever the member uses the portal in a browser; a call through MCP or an API does not count. The portal never sees the certificates a CA signs: only the machine's log has them.`,
  kind: "query",
  input: z.object({}),
  run: async (actor) => {
    const [cas, picked, mine] = await Promise.all([
      db
        .select()
        .from(sshCas)
        .where(eq(sshCas.userId, actor.userId))
        .orderBy(asc(sshCas.createdAt), asc(sshCas.id)),
      db
        .select({ caId: sshCaServices.caId, slug: sshServices.slug })
        .from(sshCaServices)
        .innerJoin(sshCas, eq(sshCas.id, sshCaServices.caId))
        .innerJoin(sshServices, eq(sshServices.id, sshCaServices.serviceId))
        .where(eq(sshCas.userId, actor.userId))
        .orderBy(asc(sshServices.slug)),
      listMySshKeys.run(actor, {}),
    ])
    const may = new Set(
      mine.services.filter((one) => one.takesCa).map((one) => one.slug)
    )
    return {
      cas: cas.map((ca) => ({
        id: ca.id,
        label: ca.label,
        description: ca.description,
        type: ca.type,
        fingerprint: ca.fingerprint,
        public_key: `${ca.type} ${ca.blob}`,
        principals: ca.principals,
        source_addresses: ca.sourceAddresses,
        services: picked
          .filter((one) => one.caId === ca.id && may.has(one.slug))
          .map((one) => one.slug),
        status: !ca.expiresAt
          ? ("waiting" as const)
          : ca.expiresAt > new Date()
            ? ("active" as const)
            : ("expired" as const),
        created_at: ca.createdAt.toISOString(),
        expires_at: ca.expiresAt?.toISOString() ?? null,
      })),
    }
  },
})

export const registerSshCa = defineAction({
  name: "register_ssh_ca",
  title: "登記自己的 SSH CA",
  description: `Registers the signed-in member's own SSH CA, or changes one: the same public key again replaces its principals, addresses, services, label and description. Machines of the services then accept certificates that CA signs, but only with one of the principals and only from the source addresses. public_key is the CA's .pub line. principals: 1 to ${MAX_PRINCIPALS} names of letters, digits and . _ @ -, not another member's account. source_addresses: 1 to ${MAX_SOURCES} addresses or networks (203.0.113.7, 203.0.113.0/24), no wider than /16 or, for IPv6, /48; a machine behind a jump host sees the jump host's address. services: slugs of list_my_ssh_keys' services with takesCa true, at least 1; the others never read a CA. Through MCP it only waits: nothing changes on any machine until the member confirms it on https://portal.winlab.tw/keys/certificates, so tell them to. Never send a private key.`,
  kind: "mutation",
  input: z.object({
    public_key: z
      .string()
      .trim()
      .min(1, "請貼上 CA 公鑰")
      .max(8192, "公鑰太長"),
    label: z.string().trim().max(60, "名稱最多 60 字").optional(),
    description: z.string().trim().max(200, "用途最多 200 字").optional(),
    principals: z
      .array(z.string().trim().max(200))
      .min(1, "請填至少 1 個 principal")
      .max(MAX_PRINCIPALS, `principal 最多 ${MAX_PRINCIPALS} 個`),
    source_addresses: z
      .array(z.string().trim().max(60))
      .min(1, "請填至少 1 個來源位址")
      .max(MAX_SOURCES, `來源位址最多 ${MAX_SOURCES} 個`),
    services: z
      .array(z.string().trim().min(1).max(32))
      .min(1, "請選至少 1 個服務")
      .max(50),
  }),
  run: async (actor, input) => {
    if (actor.agent || actor.service || actor.tokenId)
      throw new Refusal("只有成員本人登入才能登記 CA")
    const key = readCaKey(input.public_key)
    const values = {
      userId: actor.userId,
      label: (input.label || key.comment || key.type).slice(0, 60),
      description: input.description || null,
      type: key.type,
      blob: key.blob,
      fingerprint: key.fingerprint,
      principals: [...new Set(input.principals.map(readPrincipal))],
      sourceAddresses: [...new Set(input.source_addresses.map(readSource))],
    }
    const services = [...new Set(input.services)].sort()
    const usernames = await otherUsernames(actor)
    return db.transaction(async (tx) => {
      await lockKeys(tx, actor.userId)
      await lockFingerprints(tx, [key.fingerprint])
      await tx
        .delete(sshCas)
        .where(
          and(
            eq(sshCas.userId, actor.userId),
            eq(sshCas.fingerprint, key.fingerprint),
            isNull(sshCas.confirmedAt)
          )
        )
      const held = await tx
        .selectDistinct({ fingerprint: sshCas.fingerprint })
        .from(sshCas)
        .where(
          and(
            eq(sshCas.userId, actor.userId),
            ne(sshCas.fingerprint, key.fingerprint)
          )
        )
      if (held.length >= MAX_CAS) throw new Refusal(`最多 ${MAX_CAS} 個 CA`)
      const [ca] = await tx.insert(sshCas).values(values).returning()
      await check(tx, actor, ca, services, usernames)
      await tx.insert(sshCaServices).select(
        tx
          .select({
            caId: sql<string>`${ca.id}::uuid`.as("ca_id"),
            serviceId: sshServices.id,
          })
          .from(sshServices)
          .where(inArray(sshServices.slug, services))
      )
      if (onPage(actor)) await letIn(tx, actor, ca, services)
      else
        await record(tx, actor, {
          action: "request_ca",
          userId: actor.userId,
          fingerprint: ca.fingerprint,
          detail: scope(ca, services),
        })
      return {
        id: ca.id,
        fingerprint: ca.fingerprint,
        status: onPage(actor) ? ("active" as const) : ("waiting" as const),
      }
    })
  },
})

export const confirmSshCa = defineAction({
  name: "confirm_ssh_ca",
  title: "確認或恢復 SSH CA",
  description: `Lets in one of the member's CAs that waits for them, in place of what the same CA had before, or restores one that expired, as it was, for another ${CA_DAYS} days.`,
  kind: "mutation",
  idempotent: true,
  mcpExcludedBecause:
    "an agent may ask for a CA but never let one in: the member reads what it opens on /keys/certificates and confirms it there",
  input: z.object({ id: z.uuid() }),
  run: async (actor, { id }) => {
    if (!onPage(actor)) throw new Refusal("請在 Portal 網頁上確認")
    const usernames = await otherUsernames(actor)
    return db.transaction(async (tx) => {
      await lockKeys(tx, actor.userId)
      const [ca] = await tx
        .select()
        .from(sshCas)
        .where(and(eq(sshCas.id, id), eq(sshCas.userId, actor.userId)))
      if (!ca) throw new Refusal("找不到這個 CA，請重新整理")
      if (ca.expiresAt && ca.expiresAt > new Date()) return { confirmed: true }
      await lockFingerprints(tx, [ca.fingerprint])
      const rows = await tx
        .select({ slug: sshServices.slug })
        .from(sshCaServices)
        .innerJoin(sshServices, eq(sshServices.id, sshCaServices.serviceId))
        .where(eq(sshCaServices.caId, id))
        .orderBy(asc(sshServices.slug))
      // One that does not take CAs holds the others up in nothing.
      const mine = await listMySshKeys.run(actor, {})
      const without = new Set(
        mine.services.filter((one) => !one.takesCa).map((one) => one.slug)
      )
      const services = rows
        .map((row) => row.slug)
        .filter((slug) => !without.has(slug))
      if (services.length === 0)
        throw new Refusal("這個 CA 沒有服務，請修改後選至少 1 個")
      await check(tx, actor, ca, services, usernames)
      await letIn(tx, actor, ca, services)
      return { confirmed: true }
    })
  },
})

export const deleteSshCa = defineAction({
  name: "delete_ssh_ca",
  title: "拿掉 SSH CA",
  description:
    "Removes one of the signed-in member's own SSH CAs by id (from list_my_ssh_cas), or a change to it that waits. The portal stops listing it at once and a machine refuses its certificates after its next read of the list, usually within a minute; one that cannot reach the portal goes on with its last list, with no limit on some machines; a connection already open stays open. Fails when it is not the member's.",
  kind: "mutation",
  confirm: true,
  idempotent: true,
  input: z.object({ id: z.uuid() }),
  run: async (actor, { id }) =>
    db.transaction(async (tx) => {
      await lockKeys(tx, actor.userId)
      const [ca] = await tx
        .delete(sshCas)
        .where(and(eq(sshCas.id, id), eq(sshCas.userId, actor.userId)))
        .returning()
      if (!ca) throw new Refusal("找不到這個 CA")
      await record(tx, actor, {
        action: "delete_ca",
        userId: actor.userId,
        fingerprint: ca.fingerprint,
        detail: ca.confirmedAt ? null : "waiting",
      })
      return { deleted: true }
    }),
})

async function otherUsernames(actor: Actor) {
  const [accounts, [me]] = await Promise.all([
    realmAccounts(),
    db
      .select({ username: user.username })
      .from(user)
      .where(eq(user.id, actor.userId)),
  ])
  const own = me?.username?.toLowerCase()
  return accounts
    .map((account) => account.username.toLowerCase())
    .filter((name) => name !== own)
}

/** What must hold when a CA is registered and again when it is let in. */
async function check(
  tx: Tx,
  actor: Actor,
  ca: Ca,
  services: string[],
  usernames: string[]
) {
  const taken = ca.principals.find((principal) =>
    usernames.some((username) => looksLike(principal, username))
  )
  if (taken) throw new Refusal(`principal「${taken}」像是別人的帳號`)
  const mine = await listMySshKeys.run(actor, {})
  const may = new Map(mine.services.map((one) => [one.slug, one]))
  const not = services.find((slug) => !may.has(slug))
  // The same answer for one that does not exist.
  if (not) throw new Refusal(`你不能用「${not}」這個服務`)
  const without = services.map((slug) => may.get(slug)!).find((s) => !s.takesCa)
  if (without)
    throw new Refusal(`「${without.name}」不收成員的 CA，請改選別的服務`)
  const [login] = await tx
    .select({ id: sshKeys.id })
    .from(sshKeys)
    .where(eq(sshKeys.fingerprint, ca.fingerprint))
    .limit(1)
  if (login) throw new Refusal("這把金鑰已經是登入金鑰，CA 要用另一把")
  const [other] = await tx
    .select({ id: sshCas.id })
    .from(sshCas)
    .where(
      and(
        eq(sshCas.fingerprint, ca.fingerprint),
        ne(sshCas.userId, actor.userId),
        isNotNull(sshCas.confirmedAt)
      )
    )
  if (other) throw new Refusal("這個 CA 已經由別的成員登記")
}

/** Machines accept the CA from their next read, in place of the row the
 * same CA had. */
async function letIn(tx: Tx, actor: Actor, ca: Ca, services: string[]) {
  const replaced = await tx
    .delete(sshCas)
    .where(
      and(
        eq(sshCas.userId, actor.userId),
        eq(sshCas.fingerprint, ca.fingerprint),
        isNotNull(sshCas.confirmedAt),
        ne(sshCas.id, ca.id)
      )
    )
    .returning({ id: sshCas.id })
  await tx
    .update(sshCas)
    .set({
      confirmedAt: sql`now()`,
      expiresAt: inDays(CA_DAYS),
      remindedAt: null,
    })
    .where(eq(sshCas.id, ca.id))
  await record(tx, actor, {
    action: ca.confirmedAt
      ? "restore_ca"
      : replaced.length
        ? "change_ca"
        : "add_ca",
    userId: actor.userId,
    fingerprint: ca.fingerprint,
    detail: scope(ca, services),
  })
}

const lastRenewed = new Map<string, number>()

/** Called whenever a member's browser session is read (lib/auth/session.ts):
 * their CAs last CA_DAYS from now. Changes the date and nothing else, never
 * brings back an expired one, and writes at most once a day. Not in the
 * change log: the page shows the date. */
export async function renewSshCas(userId: string) {
  if (Date.now() - (lastRenewed.get(userId) ?? 0) < HOUR_MS) return
  lastRenewed.set(userId, Date.now())
  try {
    await db
      .update(sshCas)
      .set({ expiresAt: inDays(CA_DAYS), remindedAt: null })
      .where(
        and(
          eq(sshCas.userId, userId),
          gt(sshCas.expiresAt, sql`now()`),
          lt(sshCas.expiresAt, inDays(CA_DAYS - 1))
        )
      )
  } catch (error) {
    // The page still opens; the next one tries again.
    lastRenewed.delete(userId)
    emitErrorLog(error, { "ssh.ca": "renew" })
  }
}

const day = (date: Date) =>
  date.toLocaleDateString("zh-TW", { timeZone: "Asia/Taipei" })

/** Mails each current member whose CA runs out within REMIND_DAYS, once. */
export async function remindSshCas() {
  const due = and(
    gt(sshCas.expiresAt, sql`now()`),
    lt(sshCas.expiresAt, inDays(REMIND_DAYS)),
    isNull(sshCas.remindedAt),
    exists(
      db
        .select({ one: sql`1` })
        .from(sshCaServices)
        .where(eq(sshCaServices.caId, sshCas.id))
    )
  )
  const rows = await db
    .select({ id: sshCas.id, userId: sshCas.userId, email: user.email })
    .from(sshCas)
    .innerJoin(user, eq(user.id, sshCas.userId))
    .where(due)
  let queued = 0
  for (const row of rows)
    try {
      // Someone who left is let in nowhere, so there is nothing to keep.
      const current = await currentOwner(row.userId)
      await db.transaction(async (tx) => {
        // Two portals run during a deploy: whoever sets the mark mails.
        const [ca] = await tx
          .update(sshCas)
          .set({ remindedAt: sql`now()` })
          .where(and(eq(sshCas.id, row.id), due))
          .returning()
        if (!ca || !current) return
        const { text, html } = mailBody({
          title: `SSH CA「${ca.label}」${day(ca.expiresAt!)} 到期`,
          paragraphs: ["在瀏覽器登入 Portal 就會自動延長。"],
          action: {
            label: "登入 Portal",
            url: `${process.env.BETTER_AUTH_URL ?? "https://portal.winlab.tw"}/keys/certificates`,
          },
        })
        await queueMail(tx, {
          kind: "ssh_ca_expiry",
          to: [row.email],
          subject: `[SSH 金鑰] CA「${ca.label}」${day(ca.expiresAt!)} 到期`,
          text,
          html,
        })
        queued++
      })
    } catch (error) {
      emitErrorLog(error, { "ssh.ca": "remind" })
    }
  return queued
}

/** Checks every hour; called once per server process. */
export function startSshCaReminder() {
  const run = () =>
    void remindSshCas().catch((error) =>
      emitErrorLog(error, { "ssh.ca": "remind" })
    )
  setInterval(run, HOUR_MS).unref()
  run()
}
