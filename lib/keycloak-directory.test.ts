import { afterEach, expect, test } from "bun:test"

import { forgetDirectoryCaches, labDirectory } from "@/lib/keycloak"

const saved = globalThis.fetch
const env = { ...process.env }

afterEach(() => {
  globalThis.fetch = saved
  process.env = { ...env }
  forgetDirectoryCaches()
})

test("cold callers share one Keycloak round and the group lists load in parallel", async () => {
  process.env.KEYCLOAK_ISSUER = "https://kc.test/realms/winlab"
  process.env.KEYCLOAK_CLIENT_ID = "portal"
  process.env.KEYCLOAK_CLIENT_SECRET = "x"
  const calls: string[] = []
  let membersInFlight = 0
  let peak = 0
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input)
    calls.push(url)
    const json = (body: unknown) => Response.json(body)
    if (url.endsWith("/token"))
      return json({ access_token: "t", expires_in: 300 })
    if (url.includes("/group-by-path/")) return json({ id: "root" })
    if (url.includes("/root/children"))
      return json([
        { id: "g1", name: "master" },
        { id: "g2", name: "114" },
        { id: "g3", name: "other" },
      ])
    membersInFlight++
    peak = Math.max(peak, membersInFlight)
    await new Promise((resolve) => setTimeout(resolve, 10))
    membersInFlight--
    return json([{ id: "u1", email: "a@b.c" }])
  }) as typeof globalThis.fetch

  const [a, b] = await Promise.all([labDirectory(), labDirectory()])
  expect(a).toBe(b)
  expect(a.get("u1")).toEqual({ email: "a@b.c", status: "master", cohort: 114 })
  expect(calls.filter((url) => url.includes("/members")).length).toBe(2)
  expect(peak).toBe(2)
  await labDirectory()
  expect(calls.filter((url) => url.includes("/members")).length).toBe(2)
})
