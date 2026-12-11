import {
  type Flight,
  keycloakAuthorize,
  noStore,
  smallBody,
  oauthError,
  origin,
  sameBrowser,
  toClient,
  unseal,
} from "@/lib/auth/mcp-oauth"

// The consent page's answer. Only this site's own form, in the browser that
// asked, counts: Origin must be this site and the cookie must match.
export async function POST(request: Request) {
  const text = await smallBody(request)
  const form = text === null ? null : new URLSearchParams(text)
  const flight = unseal<Flight>("consent", String(form?.get("t") ?? "") || null)
  if (
    !form ||
    !flight ||
    request.headers.get("origin") !== origin ||
    !sameBrowser(flight, request)
  )
    return oauthError("invalid_request")
  const location =
    form.get("allow") === "yes"
      ? keycloakAuthorize(flight)
      : toClient(flight.r, flight.s, { error: "access_denied" })
  return new Response(null, {
    status: 303,
    headers: { ...noStore, location },
  })
}
