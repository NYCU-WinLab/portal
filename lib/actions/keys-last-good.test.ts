import { expect, test } from "bun:test"

// lastGoodOr needs no database: it only wraps a read of a service's list.
const { lastGoodOr } = await import("@/lib/actions/keys")

const list = (name: string) => ({
  members: [{ username: name, keys: [`ssh-ed25519 AAAA ${name}`] }],
  certified: [name],
  agents: [],
  admitted: [],
})
const never = () => new Promise<never>(() => {})
const down = async () => {
  throw new Error("Keycloak unreachable")
}

test("with no list read before, an outage still throws", async () => {
  await expect(lastGoodOr("first", down, 50)).rejects.toThrow("unreachable")
})

test("an outage after a good read answers with the good list", async () => {
  expect(await lastGoodOr("svc", async () => list("ada"), 50)).toEqual(
    list("ada")
  )
  expect(await lastGoodOr("svc", down, 50)).toEqual(list("ada"))
})

test("a read over the budget answers with the good list", async () => {
  await lastGoodOr("slow", async () => list("ada"), 50)
  const started = Date.now()
  expect(await lastGoodOr("slow", never, 50)).toEqual(list("ada"))
  expect(Date.now() - started).toBeLessThan(1000)
})

test("a fresh answer replaces the list, so a removed member is out at once", async () => {
  await lastGoodOr("drop", async () => list("ada"), 50)
  expect(await lastGoodOr("drop", async () => list("bob"), 50)).toEqual(
    list("bob")
  )
  expect(await lastGoodOr("drop", down, 50)).toEqual(list("bob"))
})

test("each service and member has its own list", async () => {
  await lastGoodOr("a", async () => list("ada"), 50)
  await expect(lastGoodOr("b", down, 50)).rejects.toThrow()
})
