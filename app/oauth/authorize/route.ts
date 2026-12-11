import {
  flightFor,
  keycloakAuthorize,
  newCookie,
  noStore,
  oauthError,
  logRefusal,
  readAuthorize,
  seal,
  setCookie,
  toClient,
} from "@/lib/auth/mcp-oauth"

// An MCP client's authorization request. A client the lab set up (portal-mcp
// with its own redirects) goes straight to Keycloak; any other client first
// gets the consent page, before Keycloak, so a sign-in the person already
// has cannot carry them to someone else's client unasked.
export function GET(request: Request) {
  const read = readAuthorize(new URL(request.url).searchParams)
  if ("error" in read) {
    if (!read.redirect) return oauthError(read.error)
    logRefusal(read.error, 302)
    return Response.redirect(
      toClient(read.redirect, read.state ?? "", { error: read.error }),
      302
    )
  }
  const cookie = newCookie()
  const trusted = read.client.trusted.includes(read.flight.r)
  const location = trusted
    ? keycloakAuthorize(flightFor(read.flight, cookie, 600))
    : `/oauth/consent?t=${seal("consent", flightFor(read.flight, cookie, 600))}`
  return new Response(null, {
    status: 302,
    headers: {
      ...noStore,
      location,
      "set-cookie": setCookie(cookie, 600),
    },
  })
}
