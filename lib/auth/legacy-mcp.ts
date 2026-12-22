import { requireMcpAuth } from "@better-auth/mcp"

import { adminAppsOf } from "@/lib/actions/authz"
import { auth, mcpResource } from "@/lib/auth"
import { isLabMember } from "@/lib/auth/member"
import { clientName } from "@/lib/client-name"
import { refuse } from "@/lib/mcp/refuse"
import { mcpHandler } from "@/lib/mcp/server"
import { parseToolsets } from "@/lib/mcp/toolsets"
import { emitErrorLog } from "@/lib/otel"

// Tokens the portal issued itself, before Keycloak took over. Members who
// connected then keep working until their client signs in again, which now
// goes to Keycloak. Remove once no refresh token from the portal's own MCP
// sign-in is left (the developer apps' tokens never reach /mcp).
//
// Better Auth checks the bearer token (JWKS signature, issuer, audience,
// expiry) and answers 401 with the RFC 9728 challenge. The token's sub is
// the member every tool acts as.
//
// Without a jwksUrl it reads the signing keys in this process and keeps them
// for 5 minutes. Never point it at this server's own /api/auth/jwks: that
// request waits in line behind the calls that need it (issue 853).
export async function legacyMcp(request: Request) {
  let checked = false
  const guarded = requireMcpAuth(
    auth,
    (verified, claims) => {
      checked = true
      return answer(verified, claims)
    },
    { resource: mcpResource }
  )
  try {
    return await guarded(request)
  } catch (error) {
    // Better Auth answers a bad token itself, so before the token is checked
    // only a failed key read throws. That is an outage, not a bad token.
    if (checked) throw error
    emitErrorLog(error, { "http.route": "/mcp", "http.status": 503 })
    return refuse(503, "cannot read the signing keys to check the token")
  }
}

type Claims = Parameters<Parameters<typeof requireMcpAuth>[1]>[1]

async function answer(request: Request, claims: Claims) {
    // A client_credentials token names the client, not a member.
    const clientId = String(claims.azp ?? claims.client_id ?? "")
    if (!claims.sub || claims.sub === clientId)
      return refuse(403, "not a member token")
    // A valid token is not enough: the member must still be in the lab.
    try {
      if (!(await isLabMember(claims.sub)))
        return refuse(403, "no longer a lab member")
    } catch {
      return refuse(503, "cannot reach Keycloak to check membership")
    }
    let adminApps: string[]
    try {
      adminApps = [...(await adminAppsOf({ userId: claims.sub, via: "mcp" }))]
    } catch {
      return refuse(503, "cannot read the member's admin roles")
    }
    return mcpHandler.fetch(request, {
      authInfo: {
        token: "",
        clientId,
        scopes: String(claims.scope ?? "")
          .split(" ")
          .filter(Boolean),
        expiresAt: claims.exp,
        extra: {
          userId: claims.sub,
          adminApps,
          client: clientName(request),
          toolsets: [
            ...parseToolsets(
              new URL(request.url).searchParams.get("toolsets") ??
                request.headers.get("x-portal-toolsets")
            ),
          ],
        },
      },
    })
}

// A refresh token Better Auth issued, from a client that signed in before
// the move to Keycloak: its client id is Better Auth's, so /oauth/token
// hands it back to Better Auth, which checks the client and the token
// itself. The client now finds /oauth/token in the metadata
// (app/.well-known), not Better Auth's own endpoint.
export function legacyRefresh(request: Request, body: string) {
  const headers = new Headers({
    "content-type": "application/x-www-form-urlencoded",
  })
  const basic = request.headers.get("authorization")
  if (basic) headers.set("authorization", basic)
  return auth.handler(
    new Request(new URL("/api/auth/oauth2/token", request.url), {
      method: "POST",
      headers,
      body,
    })
  )
}
