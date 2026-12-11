import { afterAll, beforeAll, expect, mock, test } from "bun:test"
import { randomBytes } from "node:crypto"

// Runs the alias actions against a real, migrated Postgres named by
// ALIAS_TEST_DATABASE_URL and is skipped without one. It makes its own
// members (tagged, removed afterwards); Keycloak is stubbed out.
//   ALIAS_TEST_DATABASE_URL=… bun test lib/actions/member-aliases.db.test.ts
const url = process.env.ALIAS_TEST_DATABASE_URL
if (url) process.env.DATABASE_URL = url

// Only when it runs: bun shares module mocks across test files.
if (url) {
  const keycloak = await import("@/lib/keycloak")
  mock.module("@/lib/keycloak", () => ({
    ...keycloak,
    realmAccounts: async () => [],
    systemAccountIds: async () => new Set<string>(),
  }))
}

const TAG = `altest${randomBytes(3).toString("hex")}`

const { db } = await import("@/lib/db")
const { inArray } = await import("drizzle-orm")
const schema = await import("@/lib/db/schema")
const { Refusal, runAction } = await import("@/lib/actions/define")
const al = await import("@/lib/actions/member-aliases")

type Actor = { userId: string; via: "web" | "mcp" }
let alice: Actor
let bob: Actor
let carol: Actor

async function member(name: string, username: string): Promise<Actor> {
  const [row] = await db
    .insert(schema.user)
    .values({
      name,
      username,
      email: `${username}@${TAG}.test`,
      emailVerified: true,
    })
    .returning({ id: schema.user.id })
  return { userId: row.id, via: "web" }
}

const run = <O>(
  action: { run: (a: never, i: never) => Promise<O> },
  actor: Actor,
  input: unknown
) => runAction(action as never, actor, input) as Promise<O>

async function refused(promise: Promise<unknown>) {
  const error = await promise.then(
    () => null,
    (e: unknown) => e
  )
  expect(error).toBeInstanceOf(Refusal)
  return (error as Error).message
}

beforeAll(async () => {
  if (!url) return
  alice = await member(`${TAG}甲`, `${TAG}-alice`)
  bob = await member(`${TAG}乙`, `${TAG}-bob`)
  carol = await member(`${TAG}丙`, `${TAG}-carol`)
})

afterAll(async () => {
  if (!url) return
  await db
    .delete(schema.user)
    .where(inArray(schema.user.id, [alice.userId, bob.userId, carol.userId]))
})

test.skipIf(!url)("a member adds an alias and is found by it", async () => {
  await run(al.addMemberAlias, alice, { alias: `${TAG}Ball` })
  // Adding it again changes nothing.
  await run(al.addMemberAlias, alice, { alias: `${TAG}ball` })
  const { aliases } = await run<{ aliases: string[] }>(
    al.listMemberAliases,
    alice,
    {}
  )
  expect(aliases).toEqual([`${TAG}Ball`])

  const found = await run<{
    exact: boolean
    members: { id: string; matched: string[] }[]
  }>(al.resolveMember, { ...bob, via: "mcp" }, { name: `${TAG}BALL` })
  expect(found.exact).toBe(true)
  expect(found.members.map((m) => m.id)).toEqual([alice.userId])
  expect(found.members[0].matched).toEqual(["alias"])
})

test.skipIf(!url)("an alias belongs to one member", async () => {
  const message = await refused(
    run(al.addMemberAlias, bob, { alias: `${TAG}ball` })
  )
  expect(message).toContain(`${TAG}甲`)
})

test.skipIf(!url)("an alias cannot be another member's name", async () => {
  await refused(run(al.addMemberAlias, bob, { alias: `${TAG}-alice` }))
  await refused(run(al.addMemberAlias, bob, { alias: `${TAG}甲` }))
  // A member may add their own account as an alias; it changes nothing.
  await run(al.addMemberAlias, bob, { alias: `${TAG}-bob` })
  await run(al.removeMemberAlias, bob, { alias: `${TAG}-bob` })
})

test.skipIf(!url)("only the member changes their own aliases", async () => {
  await refused(
    run(al.addMemberAlias, bob, { alias: `${TAG}x`, user_id: alice.userId })
  )
  await refused(
    run(al.removeMemberAlias, bob, {
      alias: `${TAG}ball`,
      user_id: alice.userId,
    })
  )
})

test.skipIf(!url)("a partial name lists every member it fits", async () => {
  const found = await run<{ exact: boolean; members: { id: string }[] }>(
    al.resolveMember,
    alice,
    { name: `${TAG}-` }
  )
  expect(found.exact).toBe(false)
  expect(found.members.map((m) => m.id).sort()).toEqual(
    [alice.userId, bob.userId, carol.userId].sort()
  )
})

test.skipIf(!url)("recipients must each mean one member", async () => {
  const one = await al.resolveRecipients(alice as never, [
    `${TAG}ball`,
    `${TAG}-bob`,
    bob.userId,
  ])
  expect(one.map((m) => m.id)).toEqual([alice.userId, bob.userId])
  await refused(al.resolveRecipients(alice as never, [`${TAG}-nobody`]))
  // A partial name is never enough for a recipient.
  await refused(al.resolveRecipients(alice as never, [`${TAG}-`]))
})

test.skipIf(!url)(
  "a member id is never an alias and always means that member",
  async () => {
    const message = await refused(
      run(al.addMemberAlias, alice, { alias: bob.userId })
    )
    expect(message).toContain("id")
    // Even an id-shaped alias already in the table cannot take over the id.
    const inserted = await db
      .insert(schema.memberAliases)
      .values({ userId: alice.userId, alias: bob.userId.toUpperCase() })
      .then(
        () => true,
        () => false
      )
    expect(inserted).toBe(false)
    const to = await al.resolveRecipients(alice as never, [
      bob.userId.toUpperCase(),
    ])
    expect(to.map((m) => m.id)).toEqual([bob.userId])
    await refused(
      al.resolveRecipients(alice as never, [
        "00000000-0000-4000-8000-000000000000",
      ])
    )
  }
)

test.skipIf(!url)("removing an alias forgets it", async () => {
  const { removed } = await run<{ removed: boolean }>(
    al.removeMemberAlias,
    alice,
    { alias: `${TAG}BALL` }
  )
  expect(removed).toBe(true)
  const found = await run<{ members: unknown[] }>(al.resolveMember, alice, {
    name: `${TAG}ball`,
  })
  expect(found.members).toEqual([])
})
