import { serverMetadata } from "@/lib/auth/mcp-oauth"

// A client that looks for OpenID Connect discovery before RFC 8414 gets the
// same authorization server as oauth-authorization-server, never Better
// Auth's old one (see that route).
export const GET = () =>
  Response.json(serverMetadata(), {
    headers: { "cache-control": "public, max-age=300" },
  })
