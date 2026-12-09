import { authenticate, oauthError, upstream } from "@/lib/auth/mcp-oauth"

// RFC 7009: a client signing out. Keycloak revokes the token.
export async function POST(request: Request) {
  const form = new URLSearchParams(await request.text().catch(() => ""))
  if (!authenticate(request, form)) return oauthError("invalid_client", 401)
  const token = form.get("token")
  if (!token) return oauthError("invalid_request")
  const hint = form.get("token_type_hint")
  return upstream("revoke", {
    token,
    ...(hint === "refresh_token" || hint === "access_token"
      ? { token_type_hint: hint }
      : {}),
  })
}
