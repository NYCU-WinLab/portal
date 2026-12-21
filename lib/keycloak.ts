// Reads and manages /lab-member/* in Keycloak via the dedicated backend M2M
// service account (KEYCLOAK_ADMIN_CLIENT_ID / _SECRET, falling back to
// KEYCLOAK_CLIENT_ID / _SECRET for reads when unset). Browser sign-in uses
// KEYCLOAK_CLIENT_ID. Members change their own account in Keycloak's console.

import type { Email, Username } from "@/lib/applications/domain/values"
import {
  KeycloakUnavailable,
  type KeycloakDirectory,
  type KeycloakProvisioner,
  type NewKeycloakUser,
} from "@/lib/applications/ports"
import { traced } from "@/lib/otel"

const issuer = () => process.env.KEYCLOAK_ISSUER!
const adminClientId = () =>
  process.env.KEYCLOAK_ADMIN_CLIENT_ID || process.env.KEYCLOAK_CLIENT_ID!
const adminClientSecret = () =>
  process.env.KEYCLOAK_ADMIN_CLIENT_SECRET ||
  process.env.KEYCLOAK_CLIENT_SECRET!
const timeout = (ms = 5000) => AbortSignal.timeout(ms)
let cached: { token: string; expires: number } | null = null

/** A network error or timeout reaching Keycloak is an outage, not a bug. */
async function reach(path: string, request: () => Promise<Response>) {
  let response: Response
  try {
    response = await request()
  } catch (error) {
    throw new KeycloakUnavailable(`Keycloak ${path} unreachable`, {
      cause: error,
    })
  }
  if (response.status >= 500)
    throw new KeycloakUnavailable(`Keycloak ${path} ${response.status}`)
  return response
}

async function adminToken() {
  if (cached && cached.expires > Date.now() + 10_000) return cached.token
  const response = await reach("token", () =>
    fetch(`${issuer()}/protocol/openid-connect/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "client_credentials",
        client_id: adminClientId(),
        client_secret: adminClientSecret(),
      }),
      cache: "no-store",
      signal: timeout(),
    })
  )
  if (!response.ok) throw new Error(`Keycloak token ${response.status}`)
  const body = (await response.json()) as {
    access_token: string
    expires_in: number
  }
  cached = {
    token: body.access_token,
    expires: Date.now() + body.expires_in * 1000,
  }
  return cached.token
}

export type KeycloakUser = {
  username: string
  enabled?: boolean
  email?: string
  firstName?: string
  lastName?: string
  attributes?: Record<string, string[]>
}

/** One member's Keycloak record, by their Keycloak id (the OIDC sub). */
export async function getKeycloakUser(sub: string): Promise<KeycloakUser> {
  const user = await findKeycloakUser(sub)
  if (!user) throw new Error("Keycloak user 404")
  return user
}

/** Like getKeycloakUser, but null when Keycloak no longer has the account. */
export async function findKeycloakUser(
  sub: string
): Promise<KeycloakUser | null> {
  const url = `${issuer().replace("/realms/", "/admin/realms/")}/users/${encodeURIComponent(sub)}`
  const get = async () =>
    fetch(url, {
      headers: { authorization: `Bearer ${await adminToken()}` },
      cache: "no-store",
      signal: timeout(),
    })
  let response = await get()
  // A token Keycloak dropped early (restart, revocation): fetch a new one once.
  if (response.status === 401) {
    cached = null
    response = await get()
  }
  if (response.status === 404) return null
  if (!response.ok) throw new Error(`Keycloak user ${response.status}`)
  return (await response.json()) as KeycloakUser
}

/** Where a member edits their own Keycloak account. */
export const accountConsoleUrl = () => `${issuer()}/account`

/**
 * Keycloak's forgot-password page, which returns to the portal client.
 * Throws when the issuer or the client id is unset.
 */
export function resetPasswordUrl(): string {
  const base = issuer() as string | undefined
  const clientId = process.env.KEYCLOAK_CLIENT_ID
  if (!base || !clientId)
    throw new Error("KEYCLOAK_ISSUER and KEYCLOAK_CLIENT_ID must be set")
  return `${base.replace(/\/$/, "")}/login-actions/reset-credentials?client_id=${encodeURIComponent(clientId)}`
}

export const labStatuses = [
  "teacher",
  "assistant",
  "doctoral",
  "master",
  "undergrad",
  "alumni",
] as const
export type LabStatus = (typeof labStatuses)[number]
export type LabMember = { status?: LabStatus; cohort?: number; email?: string }

// alumni first, so a graduate left in an old status group is never kept in;
// then the order of labStatuses.
const statusPrecedence: readonly LabStatus[] = [
  "alumni",
  ...labStatuses.filter((status) => status !== "alumni"),
]

/**
 * The one status of someone in these /lab-member groups (names that are not
 * a status are skipped), whatever order Keycloak lists them in.
 */
export function labStatusOf(names: Iterable<string>): LabStatus | undefined {
  const held = new Set(names)
  return statusPrecedence.find((status) => held.has(status))
}

const LAB_DIRECTORY_TTL_MS = 10 * 60 * 1000

/**
 * Caches one async load for the TTL and lets concurrent cold callers share a
 * single in-flight load, so a burst of requests makes one Keycloak round. A
 * failed load is not kept: the next caller tries again.
 */
const memoResets: (() => void)[] = []

function memo<T>(load: () => Promise<T>): () => Promise<T> {
  let hit: { value: T; at: number } | null = null
  let inflight: Promise<T> | null = null
  memoResets.push(() => {
    hit = null
    inflight = null
  })
  return () => {
    if (hit && Date.now() - hit.at < LAB_DIRECTORY_TTL_MS)
      return Promise.resolve(hit.value)
    inflight ??= load()
      .then((value) => {
        hit = { value, at: Date.now() }
        return value
      })
      .finally(() => {
        inflight = null
      })
    return inflight
  }
}

// The full user list is a large body: give it more than the default 5 s.
const BIG_LIST_TIMEOUT_MS = 15_000

async function adminGet<T>(path: string, timeoutMs?: number): Promise<T> {
  const url = `${issuer().replace("/realms/", "/admin/realms/")}${path}`
  const token = await adminToken()
  const response = await reach(path, () =>
    fetch(url, {
      headers: { authorization: `Bearer ${token}` },
      cache: "no-store",
      signal: timeout(timeoutMs),
    })
  )
  if (!response.ok) throw new Error(`Keycloak ${path} ${response.status}`)
  return (await response.json()) as T
}

/**
 * The ids of a member's Keycloak sessions in the lab's app (portal-app),
 * by their Keycloak id; null when there is no answer (KEYCLOAK_APP_CLIENT_UUID
 * unset, Keycloak down or refusing). The app signs in with offline_access,
 * so its sessions are offline sessions, and their id is the access token's
 * sid. The client's uuid comes from the environment because the portal
 * client holds only view-users, which cannot look clients up.
 */
export async function appSessionIds(sub: string): Promise<Set<string> | null> {
  const client = process.env.KEYCLOAK_APP_CLIENT_UUID?.trim()
  if (!client) return null
  try {
    const sessions = await adminGet<{ id: string }[]>(
      `/users/${encodeURIComponent(sub)}/offline-sessions/${encodeURIComponent(client)}`
    )
    return new Set(sessions.map((s) => s.id))
  } catch {
    return null
  }
}

/**
 * Status and cohort of everyone in the realm's /lab-member groups, by
 * Keycloak id: /lab-member/master gives the status, /lab-member/114 the
 * cohort (民國 admission year). Someone in two status groups gets the one
 * labStatusOf picks. Read live, cached for 10 minutes, so nothing copies
 * these into the database to drift.
 */
export const labDirectory = memo(async (): Promise<Map<string, LabMember>> => {
  const root = await adminGet<{ id: string }>("/group-by-path/lab-member")
  const groups = await adminGet<{ id: string; name: string }[]>(
    `/groups/${root.id}/children?max=200&briefRepresentation=true`
  )
  const wanted = groups.flatMap((group) => {
    const status = labStatuses.find((name) => name === group.name)
    const cohort = /^\d{3}$/.test(group.name) ? Number(group.name) : undefined
    return status || cohort !== undefined ? [{ group, status, cohort }] : []
  })
  const lists = await Promise.all(
    wanted.map(({ group }) =>
      adminGet<{ id: string; email?: string }[]>(
        `/groups/${group.id}/members?max=1000&briefRepresentation=true`
      )
    )
  )
  const members = new Map<string, LabMember>()
  wanted.forEach(({ status, cohort }, i) => {
    for (const { id, email } of lists[i]) {
      const member = members.get(id) ?? {}
      if (email) member.email = email
      if (status) member.status = labStatusOf([status, member.status ?? ""])
      if (cohort !== undefined) member.cohort = cohort
      members.set(id, member)
    }
  })
  return members
})

/**
 * ROC admission-year cohorts under /lab-member (115, 114, …), newest first.
 * Cached 10 minutes via memo; cleared by forgetDirectoryCaches().
 */
export const labCohortYears = memo(async (): Promise<number[]> => {
  const root = await adminGet<{ id: string }>("/group-by-path/lab-member")
  const groups = await adminGet<{ id: string; name: string }[]>(
    `/groups/${root.id}/children?max=200&briefRepresentation=true`
  )
  return groups
    .filter((group) => /^\d{3}$/.test(group.name))
    .map((group) => Number(group.name))
    .sort((a, b) => b - a)
})

export type ProjectGroup = {
  /** The Keycloak group id: stays the same when the group is renamed. */
  id: string
  /** The slug, e.g. "tasa-satsim": the Teams topic prefix. */
  name: string
  /** What people call it, when the group has a description. */
  label: string
  /** The GitLab group path (the gitlab_path attribute), when linked. */
  gitlabPath: string | null
  members: { name: string; email: string; username: string }[]
  /** Members Keycloak has no email for, who cannot be invited. */
  unmailable: string[]
  /** Every member's Keycloak id (the OIDC sub), mailable or not. */
  memberIds: string[]
}

type RawGroup = {
  id: string
  name: string
  description?: string
  attributes?: Record<string, string[]>
}

/**
 * Whether a member (by Keycloak id, the OIDC sub) is in a project group
 * right now: read live, never cached, for deciding a write.
 */
export async function inProjectGroup(sub: string, groupName: string) {
  const paths = await getKeycloakUserGroupPaths(sub)
  return paths.includes(`/winlab-projects/${groupName}`)
}

/**
 * The full paths (`/lab-member/114`) of every group a member (by Keycloak id,
 * the OIDC sub) is directly in, read live.
 */
export async function getKeycloakUserGroupPaths(sub: string) {
  const groups = await adminGet<{ path?: string }[]>(
    `/users/${encodeURIComponent(sub)}/groups?max=500&briefRepresentation=true`
  )
  return groups.flatMap((g) => (g.path ? [g.path] : []))
}

/**
 * The project groups under /winlab-projects, with their members, for
 * inviting a whole project to a meeting. Read live, cached for 10 minutes.
 */
export const projectGroups = memo(async (): Promise<ProjectGroup[]> => {
  const root = await adminGet<{ id: string }>("/group-by-path/winlab-projects")
  const children = await adminGet<RawGroup[]>(
    `/groups/${root.id}/children?max=500&briefRepresentation=false`
  )
  const groups = await Promise.all(
    children.map(async (group) => {
      // The full representation is what carries each member's email.
      const people = await adminGet<
        {
          id: string
          username: string
          email?: string
          firstName?: string
          lastName?: string
          attributes?: Record<string, string[]>
        }[]
      >(`/groups/${group.id}/members?max=1000&briefRepresentation=false`)
      const members: ProjectGroup["members"] = []
      const unmailable: string[] = []
      for (const person of people) {
        const name = displayName(person)
        if (person.email)
          members.push({ name, email: person.email, username: person.username })
        else unmailable.push(name)
      }
      return {
        id: group.id,
        name: group.name,
        label:
          group.description?.trim() ||
          group.attributes?.description?.[0]?.trim() ||
          group.name,
        gitlabPath: group.attributes?.gitlab_path?.[0]?.trim() || null,
        members,
        unmailable,
        memberIds: people.map((person) => person.id),
      }
    })
  )
  groups.sort((a, b) => a.name.localeCompare(b.name))
  return groups
})

/**
 * The Keycloak ids of the people in one project group, read now, for the
 * moment a project is archived (issue 786); null when the group is gone.
 */
export async function projectGroupMemberIds(
  groupId: string
): Promise<string[] | null> {
  try {
    const people = await adminGet<{ id: string }[]>(
      `/groups/${encodeURIComponent(groupId)}/members?max=1000&briefRepresentation=true`
    )
    return people.map((person) => person.id)
  } catch (error) {
    if (error instanceof Error && / 404$/.test(error.message)) return null
    throw error
  }
}

/** A member of a Keycloak group, as /groups invites them. */
export type KeycloakGroupMember = {
  id: string
  email: string | null
  name: string | null
  username: string | null
}

/**
 * The cohort groups under /lab-member (114, 113, …), newest first, each
 * with its members, for adding a whole cohort to a mailing list.
 */
export async function labCohorts() {
  const root = await adminGet<{ id: string }>("/group-by-path/lab-member")
  const groups = await adminGet<{ id: string; name: string }[]>(
    `/groups/${root.id}/children?max=200&briefRepresentation=true`
  )
  const cohorts = await Promise.all(
    groups
      .filter((group) => /^\d{3}$/.test(group.name))
      .map(async (group) => {
        const people = await adminGet<
          {
            id: string
            username: string
            email?: string
            firstName?: string
            lastName?: string
            attributes?: Record<string, string[]>
          }[]
        >(`/groups/${group.id}/members?max=1000&briefRepresentation=false`)
        return {
          name: group.name,
          members: people.map((p): KeycloakGroupMember => ({
            id: p.id,
            email: p.email ?? null,
            name: displayName(p),
            username: p.username,
          })),
        }
      })
  )
  return cohorts.sort((a, b) => b.name.localeCompare(a.name))
}

/** The groups one member is in, by their Keycloak id. */
export async function keycloakUserGroups(sub: string) {
  const groups: { name: string; path: string }[] = []
  for (let first = 0; ; first += 100) {
    const page = await adminGet<{ name: string; path: string }[]>(
      `/users/${encodeURIComponent(sub)}/groups?first=${first}&max=100`
    )
    groups.push(...page)
    if (page.length < 100) return groups
  }
}

/** One enabled realm account, as the member directory shows it. */
export type RealmAccount = {
  id: string
  username: string
  email?: string
  firstName?: string
  lastName?: string
  attributes: Record<string, string | undefined>
}

/**
 * Ids in the realm's /system group: accounts that are not people (shared,
 * bot and test accounts). They carry real groups and attributes, so
 * Keycloak marks them here instead of the portal guessing from a username.
 */
let system: { ids: Set<string>; at: number } | null = null

export async function systemAccountIds(): Promise<Set<string>> {
  if (system && Date.now() - system.at < LAB_DIRECTORY_TTL_MS) return system.ids
  const group = await adminGet<{ id: string }>("/group-by-path/system")
  const people = await adminGet<{ id: string }[]>(
    `/groups/${group.id}/members?max=1000&briefRepresentation=true`
  )
  system = { ids: new Set(people.map(({ id }) => id)), at: Date.now() }
  return system.ids
}

let systemNames: { names: Set<string>; at: number } | null = null

/** Lowercase usernames of the /system group's accounts, for reserved names. */
export async function systemAccountUsernames(): Promise<Set<string>> {
  if (systemNames && Date.now() - systemNames.at < LAB_DIRECTORY_TTL_MS)
    return systemNames.names
  const group = await adminGet<{ id: string }>("/group-by-path/system")
  const people = await adminGet<{ username: string }[]>(
    `/groups/${group.id}/members?max=1000&briefRepresentation=true`
  )
  systemNames = {
    names: new Set(people.map((p) => p.username.toLowerCase())),
    at: Date.now(),
  }
  return systemNames.names
}

/** Every enabled account in the realm, /system ones too. Cached 10 minutes. */
const enabledAccounts = memo(async (): Promise<RealmAccount[]> => {
  const users = await adminGet<
    (Omit<RealmAccount, "attributes"> & {
      enabled?: boolean
      attributes?: Record<string, string[]>
    })[]
  >("/users?max=5000&briefRepresentation=false", BIG_LIST_TIMEOUT_MS)
  // Keycloak ignores enabled=true on this endpoint, so filter here.
  return users
    .filter((u) => u.enabled)
    .map((u) => ({
      id: u.id,
      username: u.username,
      email: u.email,
      firstName: u.firstName,
      lastName: u.lastName,
      attributes: Object.fromEntries(
        Object.entries(u.attributes ?? {}).map(([key, values]) => [
          key,
          values[0]?.trim() || undefined,
        ])
      ),
    }))
})

/**
 * Every enabled account in the realm except those in /system, with each
 * attribute's first value. Both reads are cached 10 minutes.
 */
export async function realmAccounts(): Promise<RealmAccount[]> {
  const [system, accounts] = await Promise.all([
    systemAccountIds(),
    enabledAccounts(),
  ])
  return accounts.filter((a) => !system.has(a.id))
}

/** Ids of every enabled account, /system ones too, from the same cache. */
export async function enabledAccountIds(): Promise<Set<string>> {
  return new Set((await enabledAccounts()).map((a) => a.id))
}

/** The name members see across the portal: the Chinese name when set. */
function displayName(person: {
  username: string
  firstName?: string
  lastName?: string
  attributes?: Record<string, string[]>
}) {
  return (
    person.attributes?.chinese_name?.[0]?.trim() ||
    [person.firstName, person.lastName].filter(Boolean).join(" ") ||
    person.username
  )
}

type Span = <T>(
  name: string,
  attributes: Record<string, string | number | boolean>,
  fn: () => Promise<T>
) => Promise<T>

type Fetch = (url: string, init: RequestInit) => Promise<Response>

/**
 * The fetch under Next's patch, looked up on each call because Next patches
 * fetch per request, after this module loads. Next's patched fetch records
 * the full URL, query included, in its own span, and these queries carry an
 * applicant's email or username. Next keeps the fetch it wrapped on
 * `_nextOriginalFetch` (node_modules/next/dist/server/lib/patch-fetch.js).
 * @vercel/otel's fetch span is turned off for these URLs in
 * instrumentation.ts.
 */
const unpatchedFetch: Fetch = (url, init) => {
  const f = globalThis.fetch as typeof globalThis.fetch & {
    _nextOriginalFetch?: typeof globalThis.fetch
  }
  return (f._nextOriginalFetch ?? f)(url, init)
}

/**
 * A client of the realm for the account application: its own token per
 * instance, one retry after a 401, and every HTTP call in a span named by
 * method and path (never the query, which carries the email, username or
 * application id being looked up). The portal client only reads; the
 * `portal-provisioner` client, scoped to a group, also writes. That scope
 * also hides everything else from it: every user search and every user it
 * cannot see answers 403, never 404. So the provisioner takes a `reader`
 * (the portal client) for its lookups and to tell a deleted user (reader
 * 404, "user_gone") from one outside its scope ("forbidden"). A 5xx, a
 * timeout or a dropped connection throws KeycloakUnavailable; any other
 * unexpected answer throws a plain Error.
 */
export class KeycloakAdmin implements KeycloakDirectory, KeycloakProvisioner {
  private token: { value: string; expires: number } | null = null
  private readonly timeoutMs: number
  private readonly http: Fetch
  private readonly span: Span
  private readonly base: string

  constructor(
    private readonly config: {
      issuer: string
      clientId: string
      clientSecret: string
      timeoutMs?: number
      fetch?: typeof globalThis.fetch
      span?: Span
      /** Sent with execute-actions-email, so the link returns to the portal. */
      actionsEmail?: { clientId?: string; redirectUri?: string }
      /** Answers this client's lookups; the portal client, for the provisioner. */
      reader?: KeycloakAdmin
      /** Group path this client is scoped to (default "/provisioning"). */
      scopedGroup?: string
    }
  ) {
    this.timeoutMs = config.timeoutMs ?? 5000
    this.http = config.fetch ?? unpatchedFetch
    this.span = config.span ?? traced
    this.base = config.issuer.replace("/realms/", "/admin/realms/")
  }

  forgetCaches(): void {
    this.token = null
  }

  async emailExists(email: Email): Promise<boolean> {
    const found = await this.get<{ email?: string }[]>(
      "/users",
      new URLSearchParams({ email: email.value, exact: "true" })
    )
    // Keycloak stores emails lowercase, but match on the answer, not on that.
    return (found ?? []).some((u) => u.email?.toLowerCase() === email.value)
  }

  async usernamesTaken(names: readonly Username[]): Promise<Set<string>> {
    const taken = new Set<string>()
    await Promise.all(
      names.map(async (name) => {
        const wanted = name.value.toLowerCase()
        const found = await this.get<{ username?: string }[]>(
          "/users",
          new URLSearchParams({ username: wanted, exact: "true" })
        )
        if ((found ?? []).some((u) => u.username?.toLowerCase() === wanted))
          taken.add(wanted)
      })
    )
    return taken
  }

  async groupExists(path: string): Promise<boolean> {
    const segments = path.split("/").filter(Boolean).map(encodeURIComponent)
    const found = await this.get<unknown>(
      `/group-by-path/${segments.join("/")}`,
      undefined,
      true
    )
    return found !== null
  }

  async findByApplicationId(id: string): Promise<string | null> {
    if (this.config.reader) return this.config.reader.findByApplicationId(id)
    const found = await this.get<{ id: string }[]>(
      "/users",
      new URLSearchParams({
        q: `portal_application_id:${id}`,
        exact: "true",
      })
    )
    return found?.[0]?.id ?? null
  }

  async createUser(user: NewKeycloakUser) {
    const response = await this.send("POST", "/users", {
      body: {
        username: user.username,
        email: user.email,
        firstName: user.firstName,
        lastName: user.lastName,
        enabled: false,
        emailVerified: true,
        attributes: user.attributes,
        groups: user.groups,
      },
    })
    if (response.status === 201) {
      const id = response.headers.get("location")?.split("/").pop()
      if (!id) throw new Error("Keycloak /users 201 without a Location")
      return { ok: true, id } as const
    }
    // 403: a group the provisioner has no rights on, or none at all.
    if (response.status === 400 || response.status === 403)
      return { ok: false, reason: "invalid" } as const
    if (response.status !== 409)
      throw new Error(`Keycloak /users ${response.status}`)
    // Keycloak's message does not say which field clashed, so ask.
    const lookup = this.config.reader ?? this
    const username = user.username.toLowerCase()
    const byName = await lookup.get<{ username?: string }[]>(
      "/users",
      new URLSearchParams({ username, exact: "true" })
    )
    if ((byName ?? []).some((u) => u.username?.toLowerCase() === username))
      return { ok: false, reason: "username_taken" } as const
    const email = user.email.toLowerCase()
    const byEmail = await lookup.get<{ email?: string }[]>(
      "/users",
      new URLSearchParams({ email, exact: "true" })
    )
    if ((byEmail ?? []).some((u) => u.email?.toLowerCase() === email))
      return { ok: false, reason: "email_taken" } as const
    throw new Error("Keycloak /users 409 without a matching user")
  }

  async readUser(id: string): ReturnType<KeycloakProvisioner["readUser"]> {
    if (this.config.reader) return this.config.reader.readUser(id)
    const u = await this.get<{
      username: string
      email?: string
      enabled: boolean
      attributes?: Record<string, string[]>
    }>(`/users/${encodeURIComponent(id)}`, undefined, true)
    if (!u) return null
    return {
      username: u.username,
      email: u.email,
      enabled: u.enabled,
      attributes: u.attributes ?? {},
    }
  }

  async joinGroup(id: string, path: string) {
    const groupId = await this.groupId(path)
    if (!groupId) return "group_missing" as const
    const response = await this.send(
      "PUT",
      `/users/${encodeURIComponent(id)}/groups/${encodeURIComponent(groupId)}`
    )
    if (response.status === 404) return "user_gone" as const
    if (response.status === 403) return this.whyJoinForbidden(id)
    if (!response.ok) throw new Error(`Keycloak join group ${response.status}`)
    return "ok" as const
  }

  async leaveGroup(id: string, path: string) {
    const groupId = await this.groupId(path)
    if (!groupId) throw new Error(`Keycloak has no group ${path}`)
    const response = await this.send(
      "DELETE",
      `/users/${encodeURIComponent(id)}/groups/${encodeURIComponent(groupId)}`
    )
    if (response.status === 404) return "gone" as const
    if (response.status === 403) return this.whyLeaveForbidden(id, path)
    if (!response.ok) throw new Error(`Keycloak leave group ${response.status}`)
    return "ok" as const
  }

  /**
   * A leave answered 403: once the user left /provisioning the provisioner
   * can no longer see them, so a rerun after the first leave lands here,
   * and so does a provisioner whose permission was taken away. The reader
   * tells them apart by whether the user is still in the group.
   */
  private async whyLeaveForbidden(
    id: string,
    path: string
  ): Promise<"ok" | "gone" | "forbidden"> {
    const reader =
      this.config.reader ??
      (this.config.scopedGroup === "/lab-member" ? this : undefined)
    if (!reader) return "forbidden"
    if ((await reader.readUser(id)) === null) return "gone"
    const memberOf = await reader.get<{ path: string }[]>(
      `/users/${encodeURIComponent(id)}/groups`,
      undefined,
      true
    )
    if (memberOf === null) return "gone"
    return memberOf.some((g) => g.path === path) ? "forbidden" : "ok"
  }

  async setEnabled(id: string, enabled: boolean) {
    const response = await this.send(
      "PUT",
      `/users/${encodeURIComponent(id)}`,
      {
        body: { enabled },
      }
    )
    if (response.status === 404) return "user_gone" as const
    if (response.status === 403) return this.whyForbidden(id)
    if (!response.ok) throw new Error(`Keycloak set enabled ${response.status}`)
    return "ok" as const
  }

  async executeActionsEmail(
    id: string,
    opts: { lifespanSeconds: number; signal: AbortSignal }
  ) {
    const query = new URLSearchParams({
      lifespan: String(opts.lifespanSeconds),
    })
    const { clientId, redirectUri } = this.config.actionsEmail ?? {}
    if (clientId) query.set("client_id", clientId)
    if (redirectUri) query.set("redirect_uri", redirectUri)
    const response = await this.send(
      "PUT",
      `/users/${encodeURIComponent(id)}/execute-actions-email`,
      { query, body: ["UPDATE_PASSWORD"], signal: opts.signal }
    )
    if (response.status === 404) return "user_gone" as const
    if (response.status === 403) return this.whyForbidden(id)
    if (response.status === 400) return "invalid" as const
    if (!response.ok)
      throw new Error(`Keycloak execute-actions-email ${response.status}`)
    return "ok" as const
  }

  /**
   * A write answered 403: the provisioner cannot see this user. The reader
   * knows whether it was deleted or merely left /provisioning.
   */
  private async whyForbidden(id: string): Promise<"user_gone" | "forbidden"> {
    const seen = await this.config.reader?.readUser(id)
    return seen === null ? "user_gone" : "forbidden"
  }

  /**
   * A join answered 403 although the reader still sees the user: either the
   * user left /provisioning ("forbidden") or the provisioner has no
   * permission on the target group ("group_forbidden", e.g. a new cohort
   * not yet added to it). The reader's view of the user's groups tells them
   * apart.
   */
  private async whyJoinForbidden(
    id: string
  ): Promise<"user_gone" | "forbidden" | "group_forbidden"> {
    const reader =
      this.config.reader ??
      (this.config.scopedGroup === "/lab-member" ? this : undefined)
    if (!reader) return "forbidden"
    if ((await reader.readUser(id)) === null) return "user_gone"
    const memberOf = await reader.get<{ path: string }[]>(
      `/users/${encodeURIComponent(id)}/groups`,
      undefined,
      true
    )
    if (memberOf === null) return "user_gone"
    const scope = this.config.scopedGroup ?? "/provisioning"
    const inScope =
      scope === "/lab-member"
        ? memberOf.some(
            (g) => g.path === "/lab-member" || g.path.startsWith("/lab-member/")
          )
        : memberOf.some((g) => g.path === scope)
    return inScope ? "group_forbidden" : "forbidden"
  }

  /**
   * The group's id, or null when no group has this path. Read through the
   * reader (the provisioner may lack view on a group it cannot manage, which
   * must not look like a missing group).
   */
  private async groupId(path: string): Promise<string | null> {
    const segments = path.split("/").filter(Boolean).map(encodeURIComponent)
    const group = await (this.config.reader ?? this).get<{ id: string }>(
      `/group-by-path/${segments.join("/")}`,
      undefined,
      true
    )
    return group?.id ?? null
  }

  private async accessToken(): Promise<string> {
    if (this.token && this.token.expires > Date.now() + 10_000)
      return this.token.value
    const path = "/protocol/openid-connect/token"
    const response = await this.call("POST", this.config.issuer + path, path, {
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "client_credentials",
        client_id: this.config.clientId,
        client_secret: this.config.clientSecret,
      }),
    })
    if (!response.ok) throw new Error(`Keycloak token ${response.status}`)
    const body = (await response.json()) as {
      access_token: string
      expires_in: number
    }
    this.token = {
      value: body.access_token,
      expires: Date.now() + body.expires_in * 1000,
    }
    return this.token.value
  }

  /** GET an admin path; null on 404 when `missingIsNull`. */
  private async get<T>(
    path: string,
    query?: URLSearchParams,
    missingIsNull = false
  ): Promise<T | null> {
    const response = await this.send("GET", path, { query })
    if (response.status === 404 && missingIsNull) return null
    if (!response.ok) throw new Error(`Keycloak ${path} ${response.status}`)
    return (await response.json()) as T
  }

  /** One admin call with the bearer token, retried once after a 401. */
  private async send(
    method: string,
    path: string,
    opts: {
      query?: URLSearchParams
      body?: unknown
      signal?: AbortSignal
    } = {}
  ): Promise<Response> {
    const url = `${this.base}${path}${opts.query ? `?${opts.query}` : ""}`
    const send = async () =>
      this.call(method, url, path, {
        headers: {
          authorization: `Bearer ${await this.accessToken()}`,
          ...(opts.body === undefined
            ? {}
            : { "content-type": "application/json" }),
        },
        body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
        signal: opts.signal,
      })
    let response = await send()
    // A token Keycloak dropped early: fetch a new one, once.
    if (response.status === 401) {
      this.token = null
      response = await send()
    }
    return response
  }

  /** One HTTP call in a span; 5xx, timeout and network errors are Unavailable. */
  private call(
    method: string,
    url: string,
    path: string,
    init: RequestInit
  ): Promise<Response> {
    return this.span(
      `keycloak ${method} ${path}`,
      { "http.request.method": method, "url.path": path },
      async () => {
        let response: Response
        try {
          response = await this.http(url, {
            ...init,
            method,
            cache: "no-store",
            // A caller's signal is its own deadline (the set-password mail
            // waits on SMTP for up to the step's 30 s); the default applies
            // only to calls that bring none.
            signal: init.signal ?? AbortSignal.timeout(this.timeoutMs),
          })
        } catch (error) {
          throw new KeycloakUnavailable(
            `Keycloak ${method} ${path} unreachable`,
            { cause: error }
          )
        }
        if (response.status >= 500)
          throw new KeycloakUnavailable(
            `Keycloak ${method} ${path} ${response.status}`
          )
        return response
      }
    )
  }
}

const readerKey = Symbol.for("portal.keycloakReader")

/** Whether the dedicated backend M2M service account (KEYCLOAK_ADMIN_CLIENT_*) is set. */
export function adminClientConfigured(): boolean {
  return Boolean(
    process.env.KEYCLOAK_ISSUER &&
    process.env.KEYCLOAK_ADMIN_CLIENT_ID &&
    process.env.KEYCLOAK_ADMIN_CLIENT_SECRET
  )
}

/** The backend M2M client (or portal client fallback for reads), scoped to /lab-member/* membership. */
export function keycloakReader(): KeycloakAdmin {
  const store = globalThis as unknown as Record<symbol, KeycloakAdmin>
  return (store[readerKey] ??= new KeycloakAdmin({
    issuer: issuer(),
    clientId: adminClientId(),
    clientSecret: adminClientSecret(),
    scopedGroup: "/lab-member",
  }))
}

const provisionerKey = Symbol.for("portal.keycloakProvisioner")

/**
 * The `portal-provisioner` client, scoped to the provisioning group: the
 * only Keycloak client that writes. Throws when its credentials are unset.
 */
export function keycloakProvisioner(): KeycloakAdmin {
  const clientId = process.env.KEYCLOAK_PROVISIONER_CLIENT_ID
  const clientSecret = process.env.KEYCLOAK_PROVISIONER_CLIENT_SECRET
  if (!clientId || !clientSecret)
    throw new Error("KEYCLOAK_PROVISIONER_CLIENT_ID and _SECRET must be set")
  const store = globalThis as unknown as Record<symbol, KeycloakAdmin>
  return (store[provisionerKey] ??= new KeycloakAdmin({
    issuer: issuer(),
    clientId,
    clientSecret,
    reader: keycloakReader(),
    actionsEmail: {
      clientId: process.env.KEYCLOAK_CLIENT_ID,
      redirectUri: process.env.BETTER_AUTH_URL,
    },
  }))
}

/** Clears this module's caches and the clients' tokens. */
export function forgetDirectoryCaches(): void {
  cached = null
  for (const reset of memoResets) reset()
  system = null
  systemNames = null
  const store = globalThis as unknown as Record<symbol, KeycloakAdmin>
  store[readerKey]?.forgetCaches()
  store[provisionerKey]?.forgetCaches()
}
