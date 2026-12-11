import {
  authenticate,
  clientRedirect,
  callbackUrl,
  digest,
  mcpResource,
  oauthError,
  type SealedCode,
  sameText,
  smallBody,
  unseal,
  upstream,
} from "@/lib/auth/mcp-oauth"

// The token endpoint. Keycloak issues every token, as portal-mcp; this only
// checks which client asks and that a code is that client's.
export async function POST(request: Request) {
  const text = await smallBody(request)
  if (text === null) return oauthError("invalid_request")
  const form = new URLSearchParams(text)
  const client = authenticate(request, form)
  if (!client) {
    if (form.get("grant_type") === "refresh_token")
      return (await import("@/lib/auth/legacy-mcp")).legacyRefresh(
        request,
        text
      )
    return oauthError("invalid_client", 401)
  }
  const resources = form.getAll("resource")
  if (
    resources.length > 1 ||
    (resources.length === 1 && resources[0] !== mcpResource)
  )
    return oauthError("invalid_target")

  const grant = form.get("grant_type")
  if (grant === "authorization_code") {
    const code = unseal<SealedCode>("code", form.get("code"))
    const verifier = form.get("code_verifier") ?? ""
    if (
      !code ||
      !sameText(code.c, digest(client.id)) ||
      form.get("redirect_uri") !== code.r ||
      // A code from a sign-in started under an older redirect rule.
      !clientRedirect(client, code.r) ||
      !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)
    )
      return oauthError("invalid_grant")
    return upstream("token", {
      grant_type: grant,
      code: code.k,
      code_verifier: verifier,
      redirect_uri: callbackUrl,
    })
  }
  if (grant === "refresh_token") {
    const token = form.get("refresh_token")
    if (!token) return oauthError("invalid_request")
    return upstream("token", { grant_type: grant, refresh_token: token })
  }
  return oauthError("unsupported_grant_type")
}
