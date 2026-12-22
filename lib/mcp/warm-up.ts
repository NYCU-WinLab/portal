import { mcpResource } from "@/lib/auth/resource"

const part = (value: object) =>
  Buffer.from(JSON.stringify(value)).toString("base64url")

/** A token nobody signed: checking it loads the issuer's keys, then fails. */
const unsigned = (issuer: string, alg: string) =>
  `${part({ alg, typ: "JWT", kid: "warm-up" })}.${part({ iss: issuer })}.AA`

/**
 * Sends /mcp one refused call per kind of token, so the first real call finds
 * the signing keys in memory. A deploy moves every member's connection to the
 * new process at once, and a key read then waits behind all of them.
 *
 * Throws when this site's own keys cannot be read. Keycloak out of reach does
 * not count: a deploy must work while it is down.
 */
export async function warmUp(post: (request: Request) => Promise<Response>) {
  const call = (issuer: string, alg: string) =>
    post(
      new Request(mcpResource, {
        method: "POST",
        headers: { authorization: `Bearer ${unsigned(issuer, alg)}` },
      })
    )
  const [own] = await Promise.all([
    call(new URL("/api/auth", mcpResource).toString(), "EdDSA"),
    call(process.env.KEYCLOAK_ISSUER!, "RS256").catch(() => null),
  ])
  if (own.status !== 401)
    throw new Error(`the key check answered ${own.status}, not 401`)
}
