import { noStore, oauthError, register, smallBody } from "@/lib/auth/mcp-oauth"

// RFC 7591 dynamic client registration for MCP clients. The client id is
// sealed, not stored, so anyone may register (see lib/auth/mcp-oauth.ts).
export async function POST(request: Request) {
  const text = await smallBody(request)
  let body: unknown = null
  try {
    body = text ? JSON.parse(text) : null
  } catch {}
  const result = register(body)
  if (!result.ok) return oauthError(result.error)
  return Response.json(result.client, { status: 201, headers: noStore })
}
