import { afterAll, beforeAll, expect, mock, test } from "bun:test"
import { randomBytes } from "node:crypto"

// Project channels (issue 513) against a real, migrated Postgres named by
// INBOX_TEST_DATABASE_URL; skipped without one. Keycloak is stubbed: each
// test passes the groups straight to syncProjectChannels.
const url = process.env.INBOX_TEST_DATABASE_URL
if (url) process.env.DATABASE_URL = url

const TAG = `pctest${randomBytes(3).toString("hex")}`
const KEYS = ["alice", "bob", "carol", "dave", "eve"]

if (url) {
  const keycloak = await import("@/lib/keycloak")
  mock.module("@/lib/keycloak", () => ({
    ...keycloak,
    realmAccounts: async () => [],
    systemAccountIds: async () => new Set<string>(),
    projectGroups: async () => [],
  }))
  const auth = await import("@/lib/auth/member")
  mock.module("@/lib/auth/member", () => ({
    ...auth,
    isLabMember: async () => true,
    isLabMemberNow: async () => true,
  }))
}

const { db } = await import("@/lib/db")
const { and, eq, inArray, isNotNull } = await import("drizzle-orm")
const schema = await import("@/lib/db/schema")
const { Refusal, runAction } = await import("@/lib/actions/define")
const ch = await import("@/lib/actions/chat")
const ag = await import("@/lib/actions/agents")
const pc = await import("@/lib/actions/project-channels")

type Actor = {
  userId: string
  via: "web" | "mcp" | "api"
  agent?: "account"
  agentId?: string
}
const web: Record<string, Actor> = {}
/** Keycloak id (sub) of each test member; eve has none: never signed in. */
const sub: Record<string, string> = {}
const run = <O>(action: unknown, actor: Actor, input: unknown) =>
  runAction(action as never, actor, input) as Promise<O>
async function refused(promise: Promise<unknown>, text?: string) {
  const error = await promise.then(
    () => null,
    (e: unknown) => e
  )
  expect(error).toBeInstanceOf(Refusal)
  if (text) expect(String(error)).toContain(text)
}

const gid = (key: string) => `${TAG}-gid-${key}`
function group(key: string, members: string[], label?: string) {
  return {
    id: gid(key),
    name: `${TAG}-${key}`,
    label: label ?? `${TAG}-${key}`,
    gitlabPath: null,
    members: [],
    unmailable: [],
    memberIds: members.map((m) => sub[m] ?? `${TAG}-nosub-${m}`),
  }
}
async function channelOf(key: string) {
  const [row] = await db
    .select()
    .from(schema.chatChannels)
    .where(eq(schema.chatChannels.keycloakGroupId, gid(key)))
  return row
}
async function usersIn(channelId: string) {
  const rows = await db
    .select({ userId: schema.chatMembers.userId })
    .from(schema.chatMembers)
    .where(
      and(
        eq(schema.chatMembers.channelId, channelId),
        isNotNull(schema.chatMembers.userId)
      )
    )
  const names = Object.fromEntries(
    Object.entries(web).map(([k, a]) => [a.userId, k])
  )
  return rows.map((r) => names[r.userId!]).sort()
}
async function agentsIn(channelId: string) {
  const rows = await db
    .select({ agentId: schema.chatMembers.agentId })
    .from(schema.chatMembers)
    .where(
      and(
        eq(schema.chatMembers.channelId, channelId),
        isNotNull(schema.chatMembers.agentId)
      )
    )
  return rows.map((r) => r.agentId)
}

let botId: string
let botHandle: string

beforeAll(async () => {
  if (!url) return
  for (const key of KEYS) {
    const [row] = await db
      .insert(schema.user)
      .values({
        name: `${TAG}${key}`,
        username: `${TAG}-${key}`,
        email: `${key}@${TAG}.test`,
        emailVerified: true,
      })
      .returning({ id: schema.user.id })
    web[key] = { userId: row.id, via: "web" }
    if (key === "eve") continue
    sub[key] = `${TAG}-sub-${key}`
    await db.insert(schema.account).values({
      accountId: sub[key],
      providerId: "keycloak",
      userId: row.id,
      updatedAt: new Date(),
    })
  }
  botHandle = `${TAG}bot`
  const bot = await run<{ id: string }>(ag.createAgent, web.bob, {
    handle: botHandle,
    name: "Bot",
  })
  botId = bot.id
})

afterAll(async () => {
  if (!url) return
  const gids = ["a", "b", "none", "held"].map(gid)
  await db
    .delete(schema.chatChannels)
    .where(inArray(schema.chatChannels.keycloakGroupId, gids))
  // The cloud's project folders the same runs made (issue 786).
  const folders = db
    .select({ id: schema.cloudSpaces.id })
    .from(schema.cloudSpaces)
    .where(inArray(schema.cloudSpaces.groupId, gids))
  await db
    .delete(schema.cloudNodes)
    .where(inArray(schema.cloudNodes.spaceId, folders))
  await db
    .delete(schema.cloudSpaces)
    .where(inArray(schema.cloudSpaces.groupId, gids))
  await db.delete(schema.user).where(
    inArray(
      schema.user.id,
      Object.values(web).map((p) => p.userId)
    )
  )
})

test.skipIf(!url)(
  "a new group gets a private channel named by its label, with its members",
  async () => {
    const result = await pc.syncProjectChannels([
      group("a", ["alice", "bob", "eve"], "專案 A"),
    ])
    expect(result.created).toBe(1)
    const channel = await channelOf("a")
    expect(channel.kind).toBe("private")
    expect(channel.name).toBe("專案 A")
    expect(channel.groupSlug).toBe(`${TAG}-a`)
    // eve never signed in to the portal: no account, not in yet.
    expect(await usersIn(channel.id)).toEqual(["alice", "bob"])
    // No message is posted at creation.
    expect(channel.lastSeq).toBe(0)

    // Running again changes nothing.
    const again = await pc.syncProjectChannels([
      group("a", ["alice", "bob", "eve"], "專案 A"),
    ])
    expect(again.created + again.added + again.removed).toBe(0)
  }
)

test.skipIf(!url)("join and leave follow the group", async () => {
  const channel = await channelOf("a")
  await run(ch.sendChatMessage, web.alice, {
    channel_id: channel.id,
    body: "hello",
  })
  let result = await pc.syncProjectChannels([
    group("a", ["alice", "bob", "carol"], "專案 A"),
  ])
  expect(result.added).toBe(1)
  expect(await usersIn(channel.id)).toEqual(["alice", "bob", "carol"])
  // carol starts with nothing unread.
  const listed = await run<{ channels: { id: string; unread: number }[] }>(
    ch.listChannels,
    web.carol,
    {}
  )
  expect(listed.channels.find((c) => c.id === channel.id)?.unread).toBe(0)

  result = await pc.syncProjectChannels([
    group("a", ["bob", "carol"], "專案 A"),
  ])
  expect(result.removed).toBe(1)
  expect(await usersIn(channel.id)).toEqual(["bob", "carol"])
  // alice can no longer read it; the message stays.
  await refused(
    run(ch.listMessages, web.alice, { channel_id: channel.id }),
    "找不到"
  )
  const kept = await run<{ messages: { body: string }[] }>(
    ch.listMessages,
    web.bob,
    { channel_id: channel.id }
  )
  expect(kept.messages.map((m) => m.body)).toEqual(["hello"])
})

test.skipIf(!url)(
  "members cannot leave, be removed, be added, or rename by hand",
  async () => {
    const channel = await channelOf("a")
    await refused(
      run(ch.leaveChannel, web.bob, { channel_id: channel.id }),
      "跟著 Keycloak 群組"
    )
    await refused(
      run(ch.removeChannelMember, web.bob, {
        channel_id: channel.id,
        member: web.carol.userId,
      }),
      "跟著 Keycloak 群組"
    )
    await refused(
      run(ch.addChannelMembers, web.bob, {
        channel_id: channel.id,
        members: [web.dave.userId],
      }),
      "跟著 Keycloak 群組"
    )
    await refused(
      run(ch.updateChannel, web.bob, {
        channel_id: channel.id,
        name: "x",
      })
    )
    expect(await usersIn(channel.id)).toEqual(["bob", "carol"])
  }
)

test.skipIf(!url)(
  "an agent enters when a group member adds it and leaves with its owner",
  async () => {
    const channel = await channelOf("a")
    // dave's agent cannot come in: dave is not in the group.
    const daveBot = await run<{ id: string }>(ag.createAgent, web.dave, {
      handle: `${TAG}dbot`,
      name: "Dave bot",
    })
    await refused(
      run(ch.addChannelMembers, web.carol, {
        channel_id: channel.id,
        members: [`@${TAG}dbot`],
      }),
      "主人不在"
    )
    expect(daveBot.id).toBeTruthy()
    await run(ch.addChannelMembers, web.carol, {
      channel_id: channel.id,
      members: [`@${botHandle}`],
    })
    expect(await agentsIn(channel.id)).toEqual([botId])

    // The sync keeps it while bob stays.
    await pc.syncProjectChannels([group("a", ["bob", "carol"], "專案 A")])
    expect(await agentsIn(channel.id)).toEqual([botId])

    const result = await pc.syncProjectChannels([
      group("a", ["carol"], "專案 A"),
    ])
    expect(result.agentsRemoved).toBe(1)
    expect(await agentsIn(channel.id)).toEqual([])
  }
)

test.skipIf(!url)(
  "a renamed group keeps its channel under the new name",
  async () => {
    const before = await channelOf("a")
    const renamed = {
      ...group("a", ["carol"], "專案 A2"),
      name: `${TAG}-a2`,
    }
    const result = await pc.syncProjectChannels([renamed])
    expect(result.renamed).toBe(1)
    expect(result.created).toBe(0)
    const after = await channelOf("a")
    expect(after.id).toBe(before.id)
    expect(after.name).toBe("專案 A2")
    expect(after.groupSlug).toBe(`${TAG}-a2`)
  }
)

test.skipIf(!url)(
  "a deleted group archives its channel, and it comes back with the group",
  async () => {
    await pc.syncProjectChannels([
      { ...group("a", ["carol"], "專案 A2"), name: `${TAG}-a2` },
      group("b", ["dave"]),
    ])
    const result = await pc.syncProjectChannels([group("b", ["dave"])])
    expect(result.archived).toBe(1)
    const channel = await channelOf("a")
    expect(channel.archivedAt).not.toBeNull()
    // Messages stay, members can still read, no one can post.
    expect(await usersIn(channel.id)).toEqual(["carol"])
    await refused(
      run(ch.sendChatMessage, web.carol, { channel_id: channel.id, body: "x" }),
      "封存"
    )
    const back = await pc.syncProjectChannels([
      { ...group("a", ["carol"], "專案 A2"), name: `${TAG}-a2` },
      group("b", ["dave"]),
    ])
    expect(back.restored).toBe(1)
    expect((await channelOf("a")).archivedAt).toBeNull()
  }
)

test.skipIf(!url)(
  "a member with no project is in no project channel",
  async () => {
    await pc.syncProjectChannels([
      { ...group("a", ["carol"], "專案 A2"), name: `${TAG}-a2` },
      group("b", ["dave"]),
      group("none", []),
    ])
    const listed = await run<{ channels: { id: string }[] }>(
      ch.listChannels,
      web.alice,
      {}
    )
    const mine = await db
      .select({ id: schema.chatChannels.id })
      .from(schema.chatChannels)
      .where(
        inArray(schema.chatChannels.keycloakGroupId, [
          gid("a"),
          gid("b"),
          gid("none"),
        ])
      )
    const ids = new Set(mine.map((m) => m.id))
    expect(listed.channels.filter((c) => ids.has(c.id))).toEqual([])
    expect(await usersIn((await channelOf("none")).id)).toEqual([])
  }
)

test.skipIf(!url)(
  "a bad read changes nothing: no groups, or many vanishing at once",
  async () => {
    await expect(pc.syncProjectChannels([])).rejects.toThrow()
    expect((await channelOf("b")).archivedAt).toBeNull()
    const many = ["m1", "m2", "m3", "m4"].map((k) => group(k, []))
    await pc.syncProjectChannels([
      ...many,
      { ...group("a", ["carol"], "專案 A2"), name: `${TAG}-a2` },
      group("b", ["dave"]),
    ])
    const result = await pc.syncProjectChannels([group("b", ["dave"])])
    expect(result.archiveSkipped).toBeGreaterThan(3)
    expect(result.archived).toBe(0)
    expect((await channelOf("a")).archivedAt).toBeNull()
    await db
      .delete(schema.chatChannels)
      .where(
        inArray(
          schema.chatChannels.keycloakGroupId,
          ["m1", "m2", "m3", "m4"].map(gid)
        )
      )
  }
)

test.skipIf(!url)(
  "an archived project keeps its channel archived and its people as they were",
  async () => {
    const result = await pc.syncProjectChannels([
      group("held", ["alice", "bob"], "封存測試"),
    ])
    expect(result.folders.created).toBe(1)
    const channel = await channelOf("held")
    // Someone archives the project (archive_project does both).
    const now = new Date()
    await db
      .update(schema.cloudSpaces)
      .set({ archivedAt: now, archivedBy: web.alice.userId })
      .where(eq(schema.cloudSpaces.groupId, gid("held")))
    await db
      .update(schema.chatChannels)
      .set({ archivedAt: now })
      .where(eq(schema.chatChannels.id, channel.id))

    const again = await pc.syncProjectChannels([
      group("held", ["alice", "bob", "carol"], "封存測試"),
    ])
    expect(again.restored + again.added).toBe(0)
    expect((await channelOf("held")).archivedAt).not.toBeNull()
    expect(await usersIn(channel.id)).toEqual(["alice", "bob"])

    // Archived by a sync (the group was gone): the group back brings both.
    await db
      .update(schema.cloudSpaces)
      .set({ archivedBy: null })
      .where(eq(schema.cloudSpaces.groupId, gid("held")))
    const back = await pc.syncProjectChannels([
      group("held", ["alice", "bob", "carol"], "封存測試"),
    ])
    expect(back.restored).toBe(1)
    expect(back.folders.restored).toBe(1)
    expect((await channelOf("held")).archivedAt).toBeNull()
    expect(await usersIn(channel.id)).toEqual(["alice", "bob", "carol"])
  }
)
