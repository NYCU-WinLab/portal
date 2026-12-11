import { issuer, mcpResource } from "@/lib/auth/mcp-oauth"

// RFC 9728 metadata for /mcp. The authorization server is this site
// (lib/auth/mcp-oauth.ts): it registers any MCP client and signs it in at
// Keycloak (realm winlab) as the public client portal-mcp, so Keycloak's
// registration stays closed and /mcp still takes Keycloak's tokens.
// offline_access keeps a client signed in past Keycloak's idle timeout.
export const GET = () =>
  Response.json(
    {
      resource: mcpResource,
      authorization_servers: [issuer],
      scopes_supported: ["openid", "offline_access"],
      bearer_methods_supported: ["header"],
      resource_name: "WinLab Portal",
    },
    { headers: { "cache-control": "public, max-age=300" } }
  )
