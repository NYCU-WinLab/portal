import {
  authenticate,
  oauthError,
  smallBody,
  upstream,
} from "@/lib/auth/mcp-oauth"

// RFC 7009: a client signing out. Keycloak revokes the token.
export async function POST(request: Request) {
  const text = await smallBody(request)
  if (text === null) return oauthError("invalid_request")
  const form = new URLSearchParams(text)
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
