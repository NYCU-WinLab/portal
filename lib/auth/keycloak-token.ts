import { and, eq } from "drizzle-orm"
import { createRemoteJWKSet, decodeJwt, errors, jwtVerify } from "jose"

import { db } from "@/lib/db"
import { account } from "@/lib/db/schema"

// MCP clients sign in at Keycloak (realm winlab) with the public client
// portal-mcp, and /mcp takes the Keycloak access token. The issuer and its keys
// come from KEYCLOAK_ISSUER, never from the token, and the audience must be
// this server's /mcp (an audience mapper on portal-mcp puts it there).

const issuer = () => process.env.KEYCLOAK_ISSUER!
// Only tokens this client asked for: another client given the same
// audience scope by mistake still cannot act for members here.
const mcpClient = () =>
  process.env.KEYCLOAK_MCP_CLIENT_ID?.trim() || "portal-mcp"
let keys: ReturnType<typeof createRemoteJWKSet> | null = null
const jwks = () =>
  (keys ??= createRemoteJWKSet(
    new URL(`${issuer()}/protocol/openid-connect/certs`)
  ))

export type McpCaller = {
  userId: string
  clientId: string
  scopes: string[]
  expiresAt?: number
}

export class TokenRefused extends Error {
  constructor(
    readonly status: 401 | 403 | 503,
    message: string
  ) {
    super(message)
  }
}

/** A Keycloak access token's claims, checked: signature, issuer, audience, typ Bearer and a subject. */
export async function verifiedAccessClaims(token: string, audience: string) {
  let claims
  try {
    ;({ payload: claims } = await jwtVerify(token, jwks(), {
      issuer: issuer(),
      audience,
    }))
  } catch (error) {
    // Keycloak's keys out of reach is an outage, not a bad token: a 401
    // would send every client back to sign in again.
    // jose throws a bare JOSEError when the key set answers non-200.
    if (
      !(error instanceof errors.JOSEError) ||
      error.constructor === errors.JOSEError ||
      error instanceof errors.JWKSTimeout ||
      error instanceof errors.JWKSInvalid
    )
      throw new TokenRefused(503, "cannot reach Keycloak to check the token")
    throw new TokenRefused(401, "invalid token")
  }
  // An ID token can carry the same issuer; only access tokens are Bearer.
  if (claims.typ !== "Bearer" || typeof claims.sub !== "string")
    throw new TokenRefused(401, "not an access token")
  return claims as typeof claims & { sub: string }
}

/** The member whose Keycloak account signed in here, or TokenRefused. A
 * service account, or someone who never signed in, has no such row. */
async function memberOf(sub: string) {
  const [link] = await db
    .select({ userId: account.userId })
    .from(account)
    .where(and(eq(account.providerId, "keycloak"), eq(account.accountId, sub)))
  if (!link)
    throw new TokenRefused(
      403,
      "sign in at the portal website once, then connect again"
    )
  return link.userId
}

/** The member a Keycloak access token acts for, or TokenRefused. */
export async function verifyKeycloakToken(
  token: string,
  audience: string
): Promise<McpCaller> {
  const claims = await verifiedAccessClaims(token, audience)
  if (claims.azp !== mcpClient())
    throw new TokenRefused(401, "token not issued for this MCP server")
  return {
    userId: await memberOf(claims.sub),
    clientId: claims.azp,
    scopes: String(claims.scope ?? "")
      .split(" ")
      .filter(Boolean),
    expiresAt: claims.exp,
  }
}

// The lab's own apps (the iOS app, NYCU-WinLab/ios) sign in at Keycloak with
// the public client portal-app (NYCU-WinLab/pki keycloak/mcp/portal-app.json):
// PKCE, its redirect is the app's own scheme, and its tokens carry the
// audience below. Such a token is the member on their own device, as a
// browser session is: /api/actions runs every action in a member app with it.
const appClient = () =>
  process.env.KEYCLOAK_APP_CLIENT_ID?.trim() || "portal-app"
export const appAudience = "https://portal.winlab.tw/api"

/** The audiences a JWT names, unverified: only to pick which check runs,
 * and every check verifies its own. [] for a token that does not parse. */
export function jwtAudiences(token: string): string[] {
  try {
    const { aud } = decodeJwt(token)
    return Array.isArray(aud) ? aud : aud ? [aud] : []
  } catch {
    return []
  }
}

/** Whether a bearer token is a JWT (a Keycloak token), not a portal key. */
export const isJwt = (token: string) => /^[\w-]+\.[\w-]+\.[\w-]+$/.test(token)

/** The member an access token from the lab's app acts for, or TokenRefused.
 * session is the Keycloak session of that sign-in (sid): the push sender
 * asks Keycloak whether it still exists before pushing to the phone. */
export async function verifyAppToken(token: string) {
  const claims = await verifiedAccessClaims(token, appAudience)
  if (claims.azp !== appClient())
    throw new TokenRefused(401, "token not issued for the lab's app")
  return {
    userId: await memberOf(claims.sub),
    expiresAt: claims.exp,
    session: typeof claims.sid === "string" ? claims.sid : undefined,
  }
}
