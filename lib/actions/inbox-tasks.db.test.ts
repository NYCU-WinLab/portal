import { afterAll, beforeAll, expect, mock, test } from "bun:test"
import { randomBytes } from "node:crypto"

// Runs the task actions against a real, migrated Postgres named by
// INBOX_TEST_DATABASE_URL and is skipped without one. Keycloak is stubbed:
// alice, bob and dave share the project group "p1", carol is in "p2" only,
// which must make no difference (issue 564). gone has a disabled account;
// test1 and test2 are /system accounts.
//   INBOX_TEST_DATABASE_URL=… bun test lib/actions/inbox-tasks.db.test.ts
const url = process.env.INBOX_TEST_DATABASE_URL
if (url) process.env.DATABASE_URL = url

const TAG = `tktest${randomBytes(3).toString("hex")}`
const u = (key: string) => `${TAG}-${key}`
const KEYS = ["alice", "bob", "carol", "dave", "gone", "test1", "test2"]

const people: Record<string, Actor> = {}

// Only when it runs: bun shares module mocks across test files.
if (url) {
  const keycloak = await import("@/lib/keycloak")
  const subs = (...keys: string[]) => new Set(keys.map((k) => `sub-${u(k)}`))
  const member = (key: string) => ({ name: key, email: "", username: u(key) })
  mock.module("@/lib/keycloak", () => ({
    ...keycloak,
    realmAccounts: async () => [],
    systemAccountIds: async () => subs("test1", "test2"),
    enabledAccountIds: async () =>
      subs("alice", "bob", "carol", "dave", "test1", "test2"),
    projectGroups: async () => [
      {
        name: "p1",
        members: [member("alice"), member("bob"), member("dave")],
      },
      { name: "p2", members: [member("carol")] },
    ],
  }))
  const auth = await import("@/lib/auth/member")
  mock.module("@/lib/auth/member", () => ({
    ...auth,
    isLabMember: async (id: string) => id !== people.gone?.userId,
  }))
}

const { db } = await import("@/lib/db")
const { and, eq, inArray } = await import("drizzle-orm")
const schema = await import("@/lib/db/schema")
const { Refusal, runAction } = await import("@/lib/actions/define")
const ib = await import("@/lib/actions/inbox")
const { HOURLY_TASKS } = await import("@/lib/actions/inbox-safety")
const { listMembers } = await import("@/lib/actions/admins")
const { listAgents } = await import("@/lib/actions/agents")
const chat = await import("@/lib/actions/chat")

type Actor = {
  userId: string
  via: "web" | "mcp" | "api"
  agent?: "account"
  agentId?: string
}

const run = <O>(action: unknown, actor: Actor, input: unknown) =>
  runAction(action as never, actor, input) as Promise<O>

async function refused(promise: Promise<unknown>) {
  const error = await promise.then(
    () => null,
    (e: unknown) => e
  )
  expect(error).toBeInstanceOf(Refusal)
}

type Thread = {
  task: { status: string; due_on: string | null } | null
  participants: { id: string; role: string }[]
  posts: { body: string }[]
}

beforeAll(async () => {
  if (!url) return
  for (const key of KEYS) {
    const [row] = await db
      .insert(schema.user)
      .values({
        name: `${TAG}${key}`,
        username: u(key),
        email: `${key}@${TAG}.test`,
        emailVerified: true,
      })
      .returning({ id: schema.user.id })
    await db.insert(schema.account).values({
      userId: row.id,
      accountId: `sub-${u(key)}`,
      providerId: "keycloak",
      updatedAt: new Date(),
    })
    people[key] = { userId: row.id, via: "web" }
  }
})

afterAll(async () => {
  if (!url) return
  await db.delete(schema.user).where(
    inArray(
      schema.user.id,
      Object.values(people).map((p) => p.userId)
    )
  )
})

let task = ""

test.skipIf(!url)(
  "members with no shared project group give each other tasks",
  async () => {
    const { alice, carol } = people
    for (const [from, to, name] of [
      [alice, carol, "carol"],
      [carol, alice, "alice"],
      [{ ...carol, via: "mcp" as const }, alice, "alice"],
    ] as const) {
      const { thread_id } = await run<{ thread_id: string }>(
        ib.createTask,
        from,
        { to: [u(name)], subject: "s", body: "b" }
      )
      const { threads } = await run<{ threads: { id: string }[] }>(
        ib.listMyInbox,
        to,
        { kind: "task" }
      )
      expect(threads.map((t) => t.id)).toContain(thread_id)
      const events = await db
        .select({ type: schema.inboxEvents.type })
        .from(schema.inboxEvents)
        .where(
          and(
            eq(schema.inboxEvents.threadId, thread_id),
            eq(schema.inboxEvents.userId, to.userId)
          )
        )
      expect(events.map((e) => e.type)).toContain("inbox.task.assigned")
      // Nobody else reads it.
      await refused(run(ib.getInboxThread, people.bob, { thread_id }))
    }
  }
)

test.skipIf(!url)("a disabled account neither gives nor gets one", async () => {
  const { alice, gone } = people
  const task = { subject: "s", body: "b" }
  await refused(run(ib.createTask, alice, { ...task, to: [u("gone")] }))
  await refused(run(ib.createTask, gone, { ...task, to: [u("alice")] }))
  const members = await run<{ id: string; active: boolean }[]>(
    listMembers,
    alice,
    {}
  )
  expect(members.find((m) => m.id === gone.userId)?.active).toBe(false)
  expect(members.find((m) => m.id === people.bob.userId)?.active).toBe(true)
})

test.skipIf(!url)("members and /system accounts never meet", async () => {
  const { alice, test1, test2 } = people
  const task = { subject: "s", body: "b" }
  const seen = async (actor: Actor) =>
    (await run<{ id: string }[]>(listMembers, actor, {})).map((m) => m.id)
  const byMember = await seen(alice)
  expect(byMember).toContain(people.bob.userId)
  expect(byMember).not.toContain(test1.userId)
  const byTest = await seen(test1)
  expect(byTest).toContain(test2.userId)
  expect(byTest).not.toContain(alice.userId)
  for (const name of [u("test1"), test1.userId])
    await refused(run(ib.createTask, alice, { ...task, to: [name] }))
  for (const name of [u("alice"), alice.userId])
    await refused(run(ib.createTask, test1, { ...task, to: [name] }))
  await run(ib.createTask, test1, { ...task, to: [u("test2")] })
  // Nor do their agents show.
  const [agent] = await db
    .insert(schema.agents)
    .values({ ownerId: test1.userId, handle: TAG, name: TAG })
    .returning({ id: schema.agents.id })
  const agentsFor = async (actor: Actor) =>
    (await run<{ agents: { id: string }[] }>(listAgents, actor, {})).agents.map(
      (a) => a.id
    )
  expect(await agentsFor(alice)).not.toContain(agent.id)
  expect(await agentsFor(test1)).toContain(agent.id)
})

test.skipIf(!url)(
  "an agent signed in as the member may give one, an agent key may not",
  async () => {
    const { bob, carol } = people
    const task = { to: [u("carol")], subject: "s", body: "b" }
    await run(ib.createTask, { ...bob, via: "api" }, task)
    await refused(
      run(
        ib.createTask,
        { ...bob, via: "api", agent: "account", agentId: carol.userId },
        task
      )
    )
  }
)

test.skipIf(!url)("30 tasks an hour, on the web too", async () => {
  const { dave } = people
  const give = () =>
    run(ib.createTask, dave, { to: [u("bob")], subject: "s", body: "b" })
  for (let i = 0; i < HOURLY_TASKS; i++) await give()
  await refused(give())
})

test.skipIf(!url)("a task reaches the assignee's inbox", async () => {
  const { alice } = people
  ;({ thread_id: task } = await run<{ thread_id: string }>(
    ib.createTask,
    alice,
    { to: [u("bob")], subject: "review", body: "please", due_on: "2026-12-31" }
  ))
  const { threads } = await run<{
    threads: { id: string; kind: string; task: unknown }[]
  }>(ib.listMyInbox, people.bob, { kind: "task" })
  expect(threads.find((t) => t.id === task)).toMatchObject({
    kind: "task",
    task: { status: "open", due_on: "2026-12-31" },
  })
})

test.skipIf(!url)("the assignee moves it; each change is posted", async () => {
  const { bob } = people
  await run(
    ib.updateTask,
    { ...bob, via: "mcp" },
    {
      thread_id: task,
      status: "done",
      due_on: null,
    }
  )
  const thread = await run<Thread>(ib.getInboxThread, people.alice, {
    thread_id: task,
  })
  expect(thread.task).toMatchObject({ status: "done", due_on: null })
  expect(thread.posts.at(-1)?.body).toContain("狀態：待辦 → 完成")
  // Nothing new: no post.
  const again = await run<{ changed: boolean }>(ib.updateTask, bob, {
    thread_id: task,
    status: "done",
  })
  expect(again.changed).toBe(false)
})

test.skipIf(!url)("in a dm a task goes to the other person", async () => {
  const { alice, bob, dave } = people
  const { channel_id } = await run<{ channel_id: string }>(chat.openDm, alice, {
    with: bob.userId,
  })
  const { assignees } = await run<{ assignees: string[] }>(
    ib.createTask,
    alice,
    { subject: "lunch", body: "please", channel_id }
  )
  expect(assignees).toEqual([`${TAG}bob`])
  // Nobody named and no dm to take it from, or a dm of other people.
  await refused(run(ib.createTask, alice, { subject: "s", body: "b" }))
  await refused(
    run(ib.createTask, dave, { subject: "s", body: "b", channel_id })
  )
})

test.skipIf(!url)("only the creator or an assignee changes it", async () => {
  const { carol, alice } = people
  await refused(run(ib.updateTask, carol, { thread_id: task, status: "open" }))
  // Someone outside the conversation would become a new reader.
  await refused(
    run(ib.updateTask, alice, {
      thread_id: task,
      assignees: [u("bob"), u("carol")],
    })
  )
  // A plain message is not a task.
  const { thread_id: message } = await run<{ thread_id: string }>(
    ib.sendMessage,
    alice,
    { to: [u("bob")], subject: "m", body: "b" }
  )
  await refused(
    run(ib.updateTask, alice, { thread_id: message, status: "done" })
  )
})

test.skipIf(!url)("a removed assignee loses the thread", async () => {
  const { alice, bob } = people
  const { createChannel } = await import("@/lib/actions/chat")
  const room = await run<{ id: string }>(createChannel, alice, {
    kind: "private",
    name: `${TAG}-two`,
    members: [u("bob"), u("dave")],
  })
  const { thread_id } = await run<{ thread_id: string }>(ib.createTask, alice, {
    to: [u("bob")],
    subject: "two",
    body: "b",
    channel_id: room.id,
  })
  // Leaving no one else is refused.
  await refused(
    run(ib.updateTask, alice, { thread_id, assignees: [u("alice")] })
  )
  await run(ib.updateTask, alice, { thread_id, assignees: [u("bob")] })
  // Same list: nothing changes.
  const same = await run<{ changed: boolean }>(ib.updateTask, alice, {
    thread_id,
    assignees: [u("bob")],
  })
  expect(same.changed).toBe(false)
  await run(ib.updateTask, alice, { thread_id, assignees: [u("dave")] })
  await refused(run(ib.getInboxThread, bob, { thread_id }))
  const thread = await run<Thread>(ib.getInboxThread, people.dave, {
    thread_id,
  })
  expect(thread.posts.at(-1)?.body).toContain("移除負責人")
})

test.skipIf(!url)(
  "with channel_id the task is posted in that channel, to its members only",
  async () => {
    const { alice } = people
    const ch = await import("@/lib/actions/chat")
    const room = await run<{ id: string }>(ch.createChannel, alice, {
      kind: "private",
      name: `${TAG}-room`,
      members: [u("bob")],
    })
    // dave is not in the channel.
    await refused(
      run(ib.createTask, alice, {
        to: [u("dave")],
        subject: "s",
        body: "b",
        channel_id: room.id,
      })
    )
    const { thread_id } = await run<{ thread_id: string }>(
      ib.createTask,
      alice,
      { to: [u("bob")], subject: "rack", body: "label it", channel_id: room.id }
    )
    const [root] = await db
      .select({ channelId: schema.chatMessages.channelId })
      .from(schema.chatMessages)
      .where(inArray(schema.chatMessages.id, [thread_id]))
    expect(root.channelId).toBe(room.id)
    await db
      .delete(schema.chatChannels)
      .where(inArray(schema.chatChannels.id, [room.id]))
  }
)
