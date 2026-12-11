import { serverMetadata } from "@/lib/auth/mcp-oauth"

// RFC 8414 metadata. Every issuer path gets the site's own authorization
// server (lib/auth/mcp-oauth.ts), the one MCP clients sign in through.
//
// /api/auth was Better Auth's issuer, before the move to Keycloak. A client
// that signed in then (Claude Code among them) keeps that issuer cached and
// reads /.well-known/oauth-authorization-server/api/auth on its next
// sign-in: given Better Auth's metadata it went to Better Auth's authorize
// endpoint, which can no longer finish a sign-in and sent the member to the
// home page with "client_id is required". The refresh tokens Better Auth
// issued still work: /oauth/token hands them back to it.
export const GET = () =>
  Response.json(serverMetadata(), {
    headers: { "cache-control": "public, max-age=300" },
  })
