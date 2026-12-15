import { afterAll, beforeAll, expect, mock, test } from "bun:test"
import { randomBytes } from "node:crypto"

// Runs the task actions against a real, migrated Postgres named by
// INBOX_TEST_DATABASE_URL and is skipped without one. Keycloak is stubbed:
// alice, bob and dave share the project group "p1", carol is in "p2" only.
//   INBOX_TEST_DATABASE_URL=… bun test lib/actions/inbox-tasks.db.test.ts
const url = process.env.INBOX_TEST_DATABASE_URL
if (url) process.env.DATABASE_URL = url

const TAG = `tktest${randomBytes(3).toString("hex")}`
const u = (key: string) => `${TAG}-${key}`

// Only when it runs: bun shares module mocks across test files.
if (url) {
  const keycloak = await import("@/lib/keycloak")
  const member = (key: string) => ({ name: key, email: "", username: u(key) })
  mock.module("@/lib/keycloak", () => ({
    ...keycloak,
    realmAccounts: async () => [],
    systemAccountIds: async () => new Set<string>(),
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
    isLabMember: async () => true,
  }))
}

const { db } = await import("@/lib/db")
const { inArray } = await import("drizzle-orm")
const schema = await import("@/lib/db/schema")
const { Refusal, runAction } = await import("@/lib/actions/define")
const ib = await import("@/lib/actions/inbox")

type Actor = { userId: string; via: "web" | "mcp" }
const people: Record<string, Actor> = {}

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
  for (const key of ["alice", "bob", "carol", "dave"]) {
    const [row] = await db
      .insert(schema.user)
      .values({
        name: `${TAG}${key}`,
        username: u(key),
        email: `${key}@${TAG}.test`,
        emailVerified: true,
      })
      .returning({ id: schema.user.id })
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

test.skipIf(!url)("a task goes only to members of a shared group", async () => {
  const { alice } = people
  await refused(
    run(ib.createTask, alice, { to: [u("carol")], subject: "s", body: "b" })
  )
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

test.skipIf(!url)("only the creator or an assignee changes it", async () => {
  const { carol, alice } = people
  await refused(run(ib.updateTask, carol, { thread_id: task, status: "open" }))
  // A new assignee outside the shared groups is refused.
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
  const { thread_id } = await run<{ thread_id: string }>(ib.createTask, alice, {
    to: [u("bob")],
    subject: "two",
    body: "b",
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
    const { alice, bob } = people
    const ch = await import("@/lib/actions/chat")
    const room = await run<{ id: string }>(ch.createChannel, alice, {
      kind: "private",
      name: `${TAG}-room`,
      members: [u("bob")],
    })
    // dave shares the group but is not in the channel.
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
