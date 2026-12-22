import { afterAll, expect, mock, test } from "bun:test"

// A database nobody answers on: reading the signing keys fails at once.
process.env.DATABASE_URL = "postgres://portal:x@127.0.0.1:1/none"
process.env.BETTER_AUTH_URL = "http://localhost:3000"
process.env.BETTER_AUTH_SECRET = "test-secret-of-at-least-32-characters"
process.env.KEYCLOAK_ISSUER = "http://127.0.0.1:1/realms/none"
process.env.KEYCLOAK_CLIENT_ID = "test"
process.env.KEYCLOAK_CLIENT_SECRET = "test"

// Every fetch fails and is noted: /mcp must not ask this server for its keys.
const fetched: string[] = []
const realFetch = globalThis.fetch
globalThis.fetch = mock(async (input: RequestInfo | URL) => {
  fetched.push(input instanceof Request ? input.url : String(input))
  throw new TypeError("fetch failed")
}) as unknown as typeof fetch
afterAll(() => {
  globalThis.fetch = realFetch
})

const { POST } = await import("@/app/mcp/route")
const { GET } = await import("@/app/mcp/ready/route")
const { warmUp } = await import("@/lib/mcp/warm-up")

const part = (value: object) =>
  Buffer.from(JSON.stringify(value)).toString("base64url")
const call = (iss: string) =>
  POST(
    new Request("http://localhost:3000/mcp", {
      method: "POST",
      headers: {
        authorization: `Bearer ${part({ alg: "EdDSA", kid: "k" })}.${part({ iss })}.AA`,
      },
    })
  )

test("a token of our own, keys unreadable: 503 with Retry-After, no fetch", async () => {
  const response = await call("http://localhost:3000/api/auth")
  expect(response.status).toBe(503)
  expect(response.headers.get("retry-after")).toBe("5")
  expect((await response.json()).error.message).toContain("signing keys")
  // Better Auth asks Keycloak for its discovery document; nothing asks us.
  expect(fetched.filter((url) => url.includes(":3000"))).toEqual([])
})

test("a Keycloak token, Keycloak out of reach: 503 with Retry-After", async () => {
  const response = await call(process.env.KEYCLOAK_ISSUER!)
  expect(response.status).toBe(503)
  expect(response.headers.get("retry-after")).toBe("5")
})

test("the health check is not ready while our own keys cannot be read", async () => {
  expect((await GET()).status).toBe(503)
})

test("warm-up needs our own keys, not Keycloak", async () => {
  const post = (own: number) => async (request: Request) => {
    const token = request.headers.get("authorization")!.split(".")[1]
    const { iss } = JSON.parse(Buffer.from(token, "base64url").toString())
    if (iss === process.env.KEYCLOAK_ISSUER) throw new Error("down")
    return new Response(null, { status: own })
  }
  expect(await warmUp(post(401))).toBeUndefined()
  expect(warmUp(post(503))).rejects.toThrow("503")
})
