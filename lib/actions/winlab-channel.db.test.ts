import { afterAll, beforeAll, expect, mock, test } from "bun:test"
import { randomBytes } from "node:crypto"

// The WinLab channel and announcements in it (issue 517), against a real,
// migrated Postgres named by INBOX_TEST_DATABASE_URL; skipped without one.
// Keycloak is stubbed: the lab roster goes straight to syncProjectChannels,
// and the mail list comes from a fake directory. Mail is only queued.
const url = process.env.INBOX_TEST_DATABASE_URL
if (url) process.env.DATABASE_URL = url

const TAG = `wltest${randomBytes(3).toString("hex")}`
const KEYS = ["admin", "alice", "bob", "carol"]

if (url) {
  const keycloak = await import("@/lib/keycloak")
  mock.module("@/lib/keycloak", () => ({
    ...keycloak,
    realmAccounts: async () => [],
    systemAccountIds: async () => new Set<string>(),
    projectGroups: async () => [],
    labDirectory: async () =>
      new Map(
        KEYS.map((k) => [`${TAG}-sub-${k}`, { email: `${k}@${TAG}.test` }])
      ),
  }))
  const auth = await import("@/lib/auth/member")
  mock.module("@/lib/auth/member", () => ({
    ...auth,
    isLabMember: async () => true,
    isLabMemberNow: async () => true,
  }))
}

const { db } = await import("@/lib/db")
const { and, asc, eq, inArray, isNotNull } = await import("drizzle-orm")
const schema = await import("@/lib/db/schema")
const { Refusal, runAction } = await import("@/lib/actions/define")
const ch = await import("@/lib/actions/chat")
const ag = await import("@/lib/actions/agents")
const bl = await import("@/lib/actions/bulletin")
const pc = await import("@/lib/actions/project-channels")
const ev = await import("@/lib/actions/inbox-events")

type Actor = {
  userId: string
  via: "web" | "mcp" | "api"
  agent?: "account"
  agentId?: string
}
const web: Record<string, Actor> = {}
const sub = (k: string) => `${TAG}-sub-${k}`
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
// A project group is always there in real runs; the sync refuses none.
const someGroup = {
  id: `${TAG}-gid`,
  name: `${TAG}-g`,
  label: `${TAG}-g`,
  gitlabPath: null,
  members: [],
  unmailable: [],
  memberIds: [],
}
const sync = (keys: string[]) =>
  pc.syncProjectChannels([someGroup], { memberIds: keys.map(sub) })

let existed = false
let winlabId = ""
let legacyIds: string[] = []
let agentId = ""
const mailIds: string[] = []

async function people(channelId: string) {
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
  return rows.flatMap((r) => names[r.userId!] ?? []).sort()
}

beforeAll(async () => {
  if (!url) return
  existed = Boolean(
    (
      await db
        .select({ id: schema.chatChannels.id })
        .from(schema.chatChannels)
        .where(eq(schema.chatChannels.keycloakGroupId, pc.WINLAB_KEY))
    ).length
  )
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
    await db.insert(schema.account).values({
      accountId: sub(key),
      providerId: "keycloak",
      userId: row.id,
      updatedAt: new Date(),
    })
  }
  await db
    .insert(schema.admins)
    .values({ userId: web.admin.userId, app: "portal" })
  // 2 announcements from before the channel, oldest first.
  const rows = await db
    .insert(schema.announcements)
    .values([
      {
        title: `${TAG} older`,
        content: "older text",
        authorId: web.admin.userId,
        createdAt: new Date("2026-05-09T01:00:00Z"),
        updatedAt: new Date("2026-05-09T01:00:00Z"),
      },
      {
        title: `${TAG} newer`,
        content: "newer text",
        authorId: web.admin.userId,
        createdAt: new Date("2026-10-30T01:00:00Z"),
        updatedAt: new Date("2026-10-30T01:00:00Z"),
      },
    ])
    .returning({ id: schema.announcements.id })
  legacyIds = rows.map((r) => r.id)
  const agent = await run<{ id: string }>(ag.createAgent, web.bob, {
    handle: `${TAG}bot`,
    name: "Bot",
  })
  agentId = agent.id
})

afterAll(async () => {
  if (!url) return
  if (mailIds.length)
    await db
      .delete(schema.mailOutbox)
      .where(inArray(schema.mailOutbox.id, mailIds))
  await db
    .delete(schema.announcements)
    .where(eq(schema.announcements.authorId, web.admin.userId))
  if (!existed && winlabId)
    await db
      .delete(schema.chatChannels)
      .where(eq(schema.chatChannels.id, winlabId))
  await db
    .delete(schema.chatChannels)
    .where(eq(schema.chatChannels.keycloakGroupId, someGroup.id))
  await db.delete(schema.user).where(
    inArray(
      schema.user.id,
      Object.values(web).map((p) => p.userId)
    )
  )
})

test.skipIf(!url)(
  "the first run makes WinLab, moves old announcements in, then adds the lab with nothing unread",
  async () => {
    const result = await sync(["admin", "alice", "bob", "carol"])
    expect(result.moved).toBeGreaterThanOrEqual(2)
    const [channel] = await db
      .select()
      .from(schema.chatChannels)
      .where(eq(schema.chatChannels.keycloakGroupId, pc.WINLAB_KEY))
    winlabId = channel.id
    expect(channel.name).toBe("WinLab")
    expect(channel.kind).toBe("private")
    expect(await people(channel.id)).toEqual(["admin", "alice", "bob", "carol"])

    // In date order, as their author, with their dates and titles.
    const moved = await db
      .select({
        title: schema.chatMessages.threadTitle,
        body: schema.chatMessages.body,
        author: schema.chatMessages.authorUserId,
        at: schema.chatMessages.createdAt,
        seq: schema.chatMessages.seq,
      })
      .from(schema.announcements)
      .innerJoin(
        schema.chatMessages,
        eq(schema.chatMessages.id, schema.announcements.messageId)
      )
      .where(inArray(schema.announcements.id, legacyIds))
      .orderBy(asc(schema.chatMessages.seq))
    expect(moved.map((m) => m.title)).toEqual([`${TAG} older`, `${TAG} newer`])
    expect(moved[0].body).toBe("older text")
    expect(moved[0].author).toBe(web.admin.userId)
    expect(moved[1].at.toISOString()).toBe("2026-10-30T01:00:00.000Z")

    // Nobody sees them as new messages, and no event went out.
    const listed = await run<{
      channels: { id: string; unread: number; winlab: boolean }[]
    }>(ch.listChannels, web.alice, {})
    const mine = listed.channels.find((c) => c.id === channel.id)
    expect(mine?.winlab).toBe(true)
    expect(mine?.unread).toBe(0)
    const events = await db
      .select({ id: schema.inboxEvents.id })
      .from(schema.inboxEvents)
      .where(eq(schema.inboxEvents.channelId, channel.id))
    expect(events).toEqual([])

    // A second run moves nothing again and changes nobody.
    const again = await sync(["admin", "alice", "bob", "carol"])
    expect(again.moved + again.added + again.removed + again.created).toBe(0)
  }
)

test.skipIf(!url)("a bad lab read never empties WinLab", async () => {
  await expect(
    pc.syncProjectChannels([someGroup], { memberIds: [] })
  ).rejects.toThrow()
  // Far fewer than are in it: add only, remove nobody.
  const thin = await sync(["admin"])
  expect(thin.removeSkipped).toBeGreaterThan(0)
  expect(await people(winlabId)).toEqual(["admin", "alice", "bob", "carol"])
  // A run without the lab read leaves WinLab alone, never archived.
  await pc.syncProjectChannels([someGroup])
  const [channel] = await db
    .select({ archivedAt: schema.chatChannels.archivedAt })
    .from(schema.chatChannels)
    .where(eq(schema.chatChannels.id, winlabId))
  expect(channel.archivedAt).toBeNull()
})

test.skipIf(!url)("a member who leaves the lab leaves WinLab", async () => {
  const result = await sync(["admin", "alice", "bob"])
  expect(result.removed).toBe(1)
  expect(await people(winlabId)).toEqual(["admin", "alice", "bob"])
  // Back in the lab: back in the channel, history readable.
  await sync(["admin", "alice", "bob", "carol"])
  const page = await run<{ messages: { thread_title: string | null }[] }>(
    ch.listMessages,
    web.carol,
    { channel_id: winlabId }
  )
  expect(page.messages.some((m) => m.thread_title === `${TAG} older`)).toBe(
    true
  )
})

test.skipIf(!url)(
  "nobody joins or leaves WinLab by hand; an agent comes in when its owner adds it",
  async () => {
    await refused(
      run(ch.leaveChannel, web.alice, { channel_id: winlabId }),
      "Keycloak"
    )
    await refused(
      run(ch.removeChannelMember, web.admin, {
        channel_id: winlabId,
        member: `${TAG}-alice`,
      })
    )
    await refused(
      run(ch.addChannelMembers, web.alice, {
        channel_id: winlabId,
        members: [`${TAG}-carol`],
      })
    )
    await run(ch.addChannelMembers, web.bob, {
      channel_id: winlabId,
      members: [`@${TAG}bot`],
    })
    const rows = await db
      .select({ id: schema.chatMembers.agentId })
      .from(schema.chatMembers)
      .where(
        and(
          eq(schema.chatMembers.channelId, winlabId),
          eq(schema.chatMembers.agentId, agentId)
        )
      )
    expect(rows.length).toBe(1)
  }
)

test.skipIf(!url)(
  "only portal admins announce; members, agents and ordinary messages cannot",
  async () => {
    const post = { title: `${TAG} t`, content: "c", notify: false }
    await refused(run(bl.createAnnouncement, web.alice, post), "管理員")
    await refused(
      run(
        bl.createAnnouncement,
        { ...web.admin, via: "mcp", agent: "account", agentId },
        post
      )
    )
    // Everyone talks there, but a plain message is not an announcement.
    const sent = await run<{ message_id: string }>(
      ch.sendChatMessage,
      web.alice,
      {
        channel_id: winlabId,
        body: "hi all",
        thread_title: "looks like one",
      }
    )
    const page = await run<{
      messages: { id: string; announcement: unknown }[]
    }>(ch.listMessages, web.bob, { channel_id: winlabId })
    expect(
      page.messages.find((m) => m.id === sent.message_id)?.announcement
    ).toBeNull()
  }
)

test.skipIf(!url)(
  "an announcement is a message: unread until seen, mailed once, agents get the text only",
  async () => {
    const created = await run<{ id: string; mailedTo: number }>(
      bl.createAnnouncement,
      web.admin,
      { title: `${TAG} drill`, content: "B09 power off", notify: true }
    )
    expect(created.mailedTo).toBe(4)
    const [row] = await db
      .select({
        messageId: schema.announcements.messageId,
        mailId: schema.announcements.mailId,
      })
      .from(schema.announcements)
      .where(eq(schema.announcements.id, created.id))
    mailIds.push(row.mailId!)
    const [mail] = await db
      .select({ bcc: schema.mailOutbox.bcc, sentAt: schema.mailOutbox.sentAt })
      .from(schema.mailOutbox)
      .where(eq(schema.mailOutbox.id, row.mailId!))
    expect(mail.bcc.length).toBe(4)

    // The member sees it unread, with no read counts; the admin sees counts.
    type Page = {
      messages: {
        id: string
        thread_title: string | null
        announcement: {
          id: string
          unread: boolean
          readers: { read: number; members: number } | null
        } | null
      }[]
    }
    const forBob = await run<Page>(ch.listMessages, web.bob, {
      channel_id: winlabId,
      announcements_only: true,
    })
    expect(forBob.messages.every((m) => m.announcement)).toBe(true)
    const mark = forBob.messages.find((m) => m.id === row.messageId)!
    expect(mark.thread_title).toBe(`${TAG} drill`)
    expect(mark.announcement).toEqual({
      id: created.id,
      unread: true,
      readers: null,
    })
    const forAdmin = await run<Page>(ch.listMessages, web.admin, {
      channel_id: winlabId,
    })
    expect(
      forAdmin.messages.find((m) => m.id === row.messageId)!.announcement
    ).toEqual({
      id: created.id,
      unread: false,
      readers: { read: 1, members: 4 },
    })

    // Still unread in the channel when old, so reading it late is recorded.
    const posted = { createdAt: schema.announcements.createdAt }
    const [{ createdAt }] = await db
      .select(posted)
      .from(schema.announcements)
      .where(eq(schema.announcements.id, created.id))
    const setPosted = (at: Date) =>
      db
        .update(schema.announcements)
        .set({ createdAt: at })
        .where(eq(schema.announcements.id, created.id))
    await setPosted(new Date(Date.now() - 45 * 864e5))
    const late = await run<Page>(ch.listMessages, web.bob, {
      channel_id: winlabId,
    })
    expect(
      late.messages.find((m) => m.id === row.messageId)!.announcement?.unread
    ).toBe(true)
    await setPosted(createdAt)

    // Unread shows even with the channel's notifications off.
    await run(ch.setChannelNotify, web.bob, {
      channel_id: winlabId,
      notify: "none",
    })
    const listed = await run<{
      channels: { id: string; announcements: number }[]
    }>(ch.listChannels, web.bob, {})
    expect(
      listed.channels.find((c) => c.id === winlabId)!.announcements
    ).toBeGreaterThanOrEqual(1)
    // The pages that show the count hear of the read, and nobody else; a
    // second read changes nothing.
    const before = {
      admin: await ev.latestEventId(web.admin.userId),
      bob: await ev.latestEventId(web.bob.userId),
      alice: await ev.latestEventId(web.alice.userId),
    }
    await run(bl.markAnnouncementRead, web.bob, { id: created.id })
    await run(bl.markAnnouncementRead, web.bob, { id: created.id })
    const heard = async (who: "admin" | "bob" | "alice") =>
      (
        await ev.eventsAfter(web[who].userId, before[who], 100, { chat: true })
      ).map((e) => e.type)
    expect(await heard("admin")).toEqual(["chat.read"])
    expect(await heard("bob")).toEqual(["chat.read"])
    expect(await heard("alice")).toEqual([])
    const after = await run<Page>(ch.listMessages, web.bob, {
      channel_id: winlabId,
    })
    expect(
      after.messages.find((m) => m.id === row.messageId)!.announcement?.unread
    ).toBe(false)
    const readers = await run<{
      readers: {
        read: number
        unread: { name: string }[]
        read_by: { name: string; read_at: string }[]
      } | null
    }>(bl.getAnnouncement, web.admin, { id: created.id })
    expect(readers.readers?.read).toBe(2)
    // The latest reader first: bob just now, the admin when posting.
    expect(readers.readers?.read_by.map((p) => p.name)).toEqual([
      `${TAG}bob`,
      `${TAG}admin`,
    ])
    expect(readers.readers?.unread.map((p) => p.name).sort()).toEqual([
      `${TAG}alice`,
      `${TAG}carol`,
    ])
    expect(
      (
        await run<{ readers: unknown }>(bl.getAnnouncement, web.alice, {
          id: created.id,
        })
      ).readers
    ).toBeNull()

    // bob's agent hears of it as owner.announcement, with no thread grant.
    const notices = await db
      .select({ type: schema.inboxEvents.type })
      .from(schema.inboxEvents)
      .where(
        and(
          eq(schema.inboxEvents.agentId, agentId),
          eq(schema.inboxEvents.messageId, row.messageId!)
        )
      )
    expect(notices.map((n) => n.type)).toContain("owner.announcement")
    const grants = await db
      .select({ id: schema.agentThreads.agentId })
      .from(schema.agentThreads)
      .where(
        and(
          eq(schema.agentThreads.agentId, agentId),
          eq(schema.agentThreads.threadRootId, row.messageId!)
        )
      )
    expect(grants).toEqual([])
    // No inbox.* event: no second mail through the inbox settings.
    const inboxMail = await db
      .select({ type: schema.inboxEvents.type })
      .from(schema.inboxEvents)
      .where(eq(schema.inboxEvents.messageId, row.messageId!))
    expect(inboxMail.some((e) => e.type.startsWith("inbox."))).toBe(false)
  }
)

test.skipIf(!url)(
  "an announcement is changed as one: never through the chat message tools",
  async () => {
    const created = await run<{ id: string }>(
      bl.createAnnouncement,
      web.admin,
      {
        title: `${TAG} edit me`,
        content: "v1",
        notify: false,
      }
    )
    const [row] = await db
      .select({ messageId: schema.announcements.messageId })
      .from(schema.announcements)
      .where(eq(schema.announcements.id, created.id))
    await refused(
      run(ch.editChatMessage, web.admin, {
        message_id: row.messageId,
        body: "v2",
      }),
      "公告"
    )
    await refused(
      run(ch.deleteChatMessage, web.admin, { message_id: row.messageId }),
      "公告"
    )
    await run(bl.updateAnnouncement, web.admin, {
      id: created.id,
      title: `${TAG} edited`,
      content: "v2",
    })
    const [message] = await db
      .select({
        title: schema.chatMessages.threadTitle,
        body: schema.chatMessages.body,
      })
      .from(schema.chatMessages)
      .where(eq(schema.chatMessages.id, row.messageId!))
    expect(message).toEqual({ title: `${TAG} edited`, body: "v2" })
    await run(bl.deleteAnnouncement, web.admin, { id: created.id })
    const [gone] = await db
      .select({ deletedAt: schema.chatMessages.deletedAt })
      .from(schema.chatMessages)
      .where(eq(schema.chatMessages.id, row.messageId!))
    expect(gone.deletedAt).not.toBeNull()
  }
)

test.skipIf(!url)(
  "an announcement always has an author, who cannot be deleted under it",
  async () => {
    // Issue 810: posts imported with no author showed as a member who left.
    const failed = (query: PromiseLike<unknown>) =>
      Promise.resolve(query).then(
        () => false,
        () => true
      )
    expect(
      await failed(
        db
          .insert(schema.announcements)
          .values({ title: TAG, content: "x" } as never)
      )
    ).toBe(true)
    const created = await run<{ id: string }>(
      bl.createAnnouncement,
      web.admin,
      { title: `${TAG} author`, content: "x", notify: false }
    )
    expect(
      await failed(
        db.delete(schema.user).where(eq(schema.user.id, web.admin.userId))
      )
    ).toBe(true)
    await run(bl.deleteAnnouncement, web.admin, { id: created.id })
  }
)
