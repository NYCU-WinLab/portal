import { oauthProviderAuthServerMetadata } from "@better-auth/oauth-provider"

import { auth } from "@/lib/auth"
import { serverMetadata } from "@/lib/auth/mcp-oauth"

// RFC 8414 metadata for two issuers. The site itself (the bare path) is the
// authorization server MCP clients use, in front of Keycloak
// (lib/auth/mcp-oauth.ts). /api/auth is Better Auth's own, for clients
// signed in before the move to Keycloak.
const betterAuth = oauthProviderAuthServerMetadata(auth)

export async function GET(
  request: Request,
  { params }: { params: Promise<{ issuer?: string[] }> }
) {
  const { issuer } = await params
  if (!issuer?.length)
    return Response.json(serverMetadata(), {
      headers: { "cache-control": "public, max-age=300" },
    })
  return betterAuth(request)
}
