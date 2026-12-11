import { and, asc, eq, isNotNull, sql } from "drizzle-orm"
import { z } from "zod"

import { listMembers } from "@/lib/actions/admins"
import { isAdmin } from "@/lib/actions/authz"
import { type Actor, defineAction, Refusal } from "@/lib/actions/define"
import { db } from "@/lib/db"
import { account, memberAliases, user, wikiPages } from "@/lib/db/schema"
import { realmAccounts } from "@/lib/keycloak"

// Member aliases (issue 462): the names members call each other, kept on
// the portal so an agent can turn "mike" or "cindy" into a member before it
// acts. resolve_member is the one lookup; resolveRecipients is what other
// actions call when they take members by name.

// A portal user id. Recipients may be named by id, so an id always means
// that member and is never accepted as an alias.
const idShape =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const alias = z
  .string()
  .trim()
  .min(1, "暱稱不能空白")
  .max(40, "暱稱最多 40 個字")

export type ResolvedMember = {
  id: string
  name: string
  username: string | null
  email: string
  name_en: string | null
  aliases: string[]
  wiki: string | null
}

type Candidate = ResolvedMember & {
  // Every name this member answers to, lower case, with the field it is.
  keys: { field: string; value: string }[]
}

const fold = (s: string) => s.trim().toLowerCase()

/** Portal user id to aliases and person page, for the members page. */
export async function aliasesAndPages() {
  const [aliasRows, pageRows] = await Promise.all([
    db
      .select({ userId: memberAliases.userId, alias: memberAliases.alias })
      .from(memberAliases)
      .orderBy(asc(memberAliases.createdAt)),
    db
      .select({ memberId: wikiPages.memberId, path: wikiPages.path })
      .from(wikiPages)
      .where(isNotNull(wikiPages.memberId)),
  ])
  const aliases = new Map<string, string[]>()
  for (const row of aliasRows)
    aliases.set(row.userId, [...(aliases.get(row.userId) ?? []), row.alias])
  const pages = new Map(pageRows.map((row) => [row.memberId!, row.path]))
  return { aliases, pages }
}

/** Keycloak id to portal user id, aliases and person page: what the
 * members page adds to the Keycloak directory. A member who never signed
 * in to the portal has no portal user and so no aliases. */
export async function memberExtras() {
  const [subs, { aliases, pages }] = await Promise.all([
    db
      .select({ userId: account.userId, sub: account.accountId })
      .from(account)
      .where(eq(account.providerId, "keycloak")),
    aliasesAndPages(),
  ])
  return new Map(
    subs.map(({ userId, sub }) => [
      sub,
      {
        user_id: userId,
        aliases: aliases.get(userId) ?? [],
        wiki: pages.get(userId) ?? null,
      },
    ])
  )
}

async function candidates(actor: Actor): Promise<Candidate[]> {
  const [members, { aliases, pages }, titles, subs, realm] = await Promise.all([
    listMembers.run(actor, {}),
    aliasesAndPages(),
    db
      .select({ memberId: wikiPages.memberId, title: wikiPages.title })
      .from(wikiPages)
      .where(isNotNull(wikiPages.memberId)),
    db
      .select({ userId: account.userId, sub: account.accountId })
      .from(account)
      .where(eq(account.providerId, "keycloak")),
    // Keycloak being down only loses the English names.
    realmAccounts().catch(() => []),
  ])
  const title = new Map(titles.map((t) => [t.memberId!, t.title]))
  const subOf = new Map(subs.map((s) => [s.userId, s.sub]))
  const english = new Map(
    realm.map((a) => [
      a.id,
      [a.firstName, a.lastName].filter(Boolean).join(" ") || null,
    ])
  )
  return members.map((m) => {
    const name_en = english.get(subOf.get(m.id) ?? "") ?? null
    const own = aliases.get(m.id) ?? []
    const keys = [
      { field: "name", value: m.name },
      { field: "username", value: m.username ?? "" },
      { field: "email", value: m.email },
      { field: "email", value: m.email.split("@")[0] },
      { field: "name_en", value: name_en ?? "" },
      { field: "wiki", value: title.get(m.id) ?? "" },
      ...own.map((value) => ({ field: "alias", value })),
    ]
      .filter((k) => k.value)
      .map((k) => ({ field: k.field, value: fold(k.value) }))
    return {
      id: m.id,
      name: m.name,
      username: m.username,
      email: m.email,
      name_en,
      aliases: own,
      wiki: pages.get(m.id) ?? null,
      keys,
    }
  })
}

/** The members a name means: every exact match on any name they answer
 * to, or when none matches exactly, every member with a name containing
 * it (two characters or more). */
export async function findMembers(actor: Actor, query: string) {
  const q = fold(query)
  const all = await candidates(actor)
  const pick = (hit: (value: string) => boolean) =>
    all.flatMap(({ keys, ...member }) => {
      const matched = [
        ...new Set(keys.filter((k) => hit(k.value)).map((k) => k.field)),
      ]
      return matched.length > 0 ? [{ ...member, matched }] : []
    })
  const exact = pick((value) => value === q)
  if (exact.length > 0 || [...q].length < 2)
    return { exact: true, members: exact }
  return { exact: false, members: pick((value) => value.includes(q)) }
}

/**
 * Members named by id, account, email, name or alias, as actions that take
 * recipients need them: each name must mean exactly one member, or the
 * action is refused with the choices.
 */
export async function resolveRecipients(actor: Actor, names: string[]) {
  const out = new Map<string, { id: string; name: string }>()
  for (const name of names) {
    // An id names exactly that member, before any name or alias.
    if (idShape.test(name.trim())) {
      const byId = await memberById(actor, name.trim())
      if (!byId) throw new Refusal(`找不到成員「${name}」`)
      out.set(byId.id, { id: byId.id, name: byId.name })
      continue
    }
    const { exact, members } = await findMembers(actor, name)
    const found = exact ? members : []
    if (found.length === 0) throw new Refusal(`找不到成員「${name}」`)
    if (found.length > 1)
      throw new Refusal(
        `「${name}」對到 ${found.length} 位成員：${found.map((m) => `${m.name}（${m.username ?? m.email}）`).join("、")}`
      )
    out.set(found[0].id, { id: found[0].id, name: found[0].name })
  }
  return [...out.values()]
}

async function memberById(actor: Actor, id: string) {
  const members = await listMembers.run(actor, {})
  return members.find((m) => m.id === id.toLowerCase()) ?? null
}

export const resolveMember = defineAction({
  name: "resolve_member",
  title: "找成員",
  description:
    "Turns a name for a person into lab members: a Chinese or English name, a nickname (球球, cindy, mike), a Keycloak account, a GitHub login, an email, or the title of their wiki person page. Call it before acting on a person the member named, and take the id from it. Exact matches (any case) come first; with none, members whose names contain the text (two characters or more), with exact false. More than one member means the name is ambiguous: ask the member which one, never pick. Each member has id, name, username, email, name_en, aliases, wiki (their person page path, or null) and matched (the fields that matched).",
  kind: "query",
  input: z.object({ name: z.string().trim().min(1).max(100) }),
  run: async (actor, input) => findMembers(actor, input.name),
})

async function target(actor: Actor, userId: string | undefined) {
  const id = userId ?? actor.userId
  if (id !== actor.userId && !(await isAdmin(actor, "portal")))
    throw new Refusal("只能改自己的暱稱")
  const [row] = await db
    .select({ id: user.id })
    .from(user)
    .where(eq(user.id, id))
  if (!row) throw new Refusal("找不到這位成員")
  return id
}

export const addMemberAlias = defineAction({
  name: "add_member_alias",
  title: "新增暱稱",
  description:
    "Adds a name a member is called by (a nickname, GitHub login or English name, up to 40 characters) so resolve_member finds them. Without user_id it is the signed-in member's own; portal admins may name any member (user_id from list_members). An alias belongs to one member: one that is already another member's name, account, email, English name, wiki page title or alias is refused. Adding one the member already has changes nothing.",
  kind: "mutation",
  additive: true,
  idempotent: true,
  input: z.object({ alias, user_id: z.uuid().optional() }),
  run: async (actor, input) => {
    if (idShape.test(input.alias)) throw new Refusal("暱稱不能是成員 id")
    const userId = await target(actor, input.user_id)
    const [taken] = await db
      .select({ userId: memberAliases.userId, name: user.name })
      .from(memberAliases)
      .innerJoin(user, eq(user.id, memberAliases.userId))
      .where(sql`lower(${memberAliases.alias}) = ${fold(input.alias)}`)
    if (taken && taken.userId !== userId)
      throw new Refusal(`「${input.alias}」已經是${taken.name}的暱稱`)
    // Someone else answering to it already would make the name ambiguous.
    const { members } = await findMembers(actor, input.alias)
    const other = members.find((m) => m.id !== userId)
    if (!taken && other)
      throw new Refusal(`「${input.alias}」已經是${other.name}的名字或帳號`)
    if (!taken)
      await db
        .insert(memberAliases)
        .values({ userId, alias: input.alias, createdBy: actor.userId })
        .onConflictDoNothing()
    return { user_id: userId, alias: input.alias }
  },
})

export const removeMemberAlias = defineAction({
  name: "remove_member_alias",
  title: "移除暱稱",
  description:
    "Removes one alias (any case) from a member. Without user_id it is the signed-in member's own; portal admins may name any member.",
  kind: "mutation",
  idempotent: true,
  input: z.object({ alias, user_id: z.uuid().optional() }),
  run: async (actor, input) => {
    const userId = await target(actor, input.user_id)
    const removed = await db
      .delete(memberAliases)
      .where(
        and(
          eq(memberAliases.userId, userId),
          sql`lower(${memberAliases.alias}) = ${fold(input.alias)}`
        )
      )
      .returning({ id: memberAliases.id })
    return { removed: removed.length > 0 }
  },
})

export const listMemberAliases = defineAction({
  name: "list_member_aliases",
  title: "成員暱稱",
  description:
    "One member's aliases, oldest first. Without user_id, the signed-in member's own.",
  kind: "query",
  input: z.object({ user_id: z.uuid().optional() }),
  run: async (actor, input) => {
    const userId = input.user_id ?? actor.userId
    const rows = await db
      .select({ alias: memberAliases.alias })
      .from(memberAliases)
      .where(eq(memberAliases.userId, userId))
      .orderBy(asc(memberAliases.createdAt))
    return { user_id: userId, aliases: rows.map((row) => row.alias) }
  },
})
