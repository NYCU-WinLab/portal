import { afterAll, describe, expect, mock, test } from "bun:test"

import { exportJWK, generateKeyPair, SignJWT } from "jose"
import { Client } from "pg"

const url = process.env.KEYS_TEST_DATABASE_URL
if (url) {
  process.env.DATABASE_URL = url
  process.env.BETTER_AUTH_URL = "http://localhost:3000"
  process.env.BETTER_AUTH_SECRET = "test-secret-of-at-least-32-characters"
  process.env.KEYCLOAK_ISSUER = "http://127.0.0.1:1/realms/none"
  process.env.KEYCLOAK_CLIENT_ID = "test"
  process.env.KEYCLOAK_CLIENT_SECRET = "test"
}

const db = new Client({ connectionString: url })
const fetched: string[] = []
const realFetch = globalThis.fetch
afterAll(async () => {
  globalThis.fetch = realFetch
  if (!url) return
  await db.query("delete from jwks where private_key = ''")
  await db.end()
})

describe.skipIf(!url)("a token the portal issued itself", () => {
  test("is checked with the keys in the database, no request to ourselves", async () => {
    const { mcpResource } = await import("@/lib/auth/resource")
    const { POST } = await import("@/app/mcp/route")
    const { GET } = await import("@/app/mcp/ready/route")

    // A signing key of ours in the jwks table, as Better Auth stores one.
    const { publicKey, privateKey } = await generateKeyPair("EdDSA")
    const kid = crypto.randomUUID()
    await db.connect()
    await db.query(
      "insert into jwks (id, public_key, private_key, created_at, alg, crv) values ($1, $2, '', to_timestamp(0), 'EdDSA', 'Ed25519')",
      [kid, JSON.stringify(await exportJWK(publicKey))]
    )

    globalThis.fetch = mock(async (input: RequestInfo | URL) => {
      fetched.push(input instanceof Request ? input.url : String(input))
      throw new TypeError("fetch failed")
    }) as unknown as typeof fetch

    // Ready although Keycloak is out of reach.
    expect((await GET()).status).toBe(200)

    const sign = (audience: string) =>
      new SignJWT({ azp: "some-client" })
        .setProtectedHeader({ alg: "EdDSA", kid })
        .setIssuer("http://localhost:3000/api/auth")
        .setAudience(audience)
        .setSubject(crypto.randomUUID())
        .setIssuedAt()
        .setExpirationTime("1m")
        .sign(privateKey)
    const call = async (token: string) => {
      const response = await POST(
        new Request(mcpResource, {
          method: "POST",
          headers: { authorization: `Bearer ${token}` },
        })
      )
      return [response.status, (await response.json()).error.message]
    }
    // Signature, issuer and audience hold; nobody has that id.
    expect(await call(await sign(mcpResource))).toEqual([
      403,
      "no longer a lab member",
    ])
    expect((await call(await sign("http://localhost:3000/other")))[0]).toBe(401)
    expect(fetched.filter((u) => u.includes("jwks"))).toEqual([])
  })
})
