import { noStore, oauthError, register } from "@/lib/auth/mcp-oauth"

// RFC 7591 dynamic client registration for MCP clients. The client id is
// sealed, not stored, so anyone may register (see lib/auth/mcp-oauth.ts).
export async function POST(request: Request) {
  const body = await request.json().catch(() => null)
  const result = register(body)
  if (!result.ok) return oauthError(result.error)
  return Response.json(result.client, { status: 201, headers: noStore })
}
