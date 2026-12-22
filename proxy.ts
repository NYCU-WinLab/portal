import { getSessionCookie } from "better-auth/cookies"
import { NextResponse, type NextRequest } from "next/server"

/** Picture and file routes that also take the lab app's token (issues 783, 821). */
const bearerPictures =
  /^\/(?:gallery\/media\/[0-9a-f-]{36}\/(?:thumb|large|original|face)|bento\/restaurants\/[^/]+\/menu-image|chat\/files\/[0-9a-f-]{36}\/(?:thumb|large|full))$/

// A fast first gate: no session cookie, no page. Pages still check the
// session itself (requireActor); a cookie alone proves nothing.
export function proxy(request: NextRequest) {
  // music.winlab.tw was its own site; its pages now live under /music.
  const host =
    request.headers.get("x-forwarded-host") ?? request.headers.get("host")
  if (host === "music.winlab.tw")
    return NextResponse.redirect(
      `https://portal.winlab.tw/music${request.nextUrl.pathname === "/" ? "" : request.nextUrl.pathname}`,
      301
    )
  if (getSessionCookie(request)) return NextResponse.next()
  // The change stream (the Mac app) and the inbox stream (a member's
  // agent) also take an API key, and a card's pictures (photos, bento
  // menus) the token of the lab's app; the route checks it.
  if (
    (request.nextUrl.pathname === "/api/events" ||
      request.nextUrl.pathname === "/api/inbox/stream" ||
      bearerPictures.test(request.nextUrl.pathname)) &&
    request.headers.has("authorization")
  )
    return NextResponse.next()
  const url = new URL("/sign-in", request.url)
  url.searchParams.set(
    "next",
    request.nextUrl.pathname + request.nextUrl.search
  )
  return NextResponse.redirect(url)
}

export const config = {
  // The upload routes check the session themselves: behind the proxy, Next
  // passes on only the first 10 MB of a body and cuts the rest (issue 656).
  // Open: sign-in and consent (they handle their own state), the auth,
  // MCP and MCP sign-in (/oauth) endpoints (they answer with OAuth errors, not redirects), Keycloak's
  // back-channel logout (a signed token), the running version, the card
  // reader's bridge (its own secret), the SSH key lists machines and API
  // keys read (a bearer key), an agent's registration code and SSH certificate (its code or key), calendar subscription links (a key in
  // the path), the about and privacy pages Google links to, the offline page (no data in it), discovery documents and static files,
  // including the portal's and the door's home-screen manifests, icons and launch screens, the service worker (a redirected one is refused and the old one stays), and the lab SSH
  // certificate setup script (public/ssh-ca/setup.sh) and the S/MIME script (public/ca/smime.sh),
  // and LiveKit's webhooks about chat calls (signed with the LiveKit key),
  // the file service's receipts and drive questions (signed too) and the cloud's share links
  // (the token in the path).
  matcher: [
    "/((?!(?:sign-in|consent|privacy|about|offline|api/auth|api/(?:chat|gallery|music)/upload|api/keycloak/backchannel-logout|api/door/(?:events|greetings|meeting|sounds|voice|open)|api/version|api/rooms|api/chat/calls/webhook|api/agents/(?:claim|ssh-certificate)|api/actions|api/ssh-keys|api/ssh-ca|api/calendar/feed|api/music/player|api/stanny/worker|api/cloud/(?:receipts|drive)|cloud/link|api/developers|rooms/join|mcp|oauth|\\.well-known|_next/static|_next/image)(?:/|$)|icon\\.png$|apple-icon\\.png$|ssh-ca/setup\\.sh$|ca/smime\\.sh$|manifest\\.webmanifest$|sw\\.js$|icon-[\\w-]+\\.png$|splash/[\\w-]+\\.png$|door/(?:manifest\\.webmanifest|[\\w-]+\\.png)$).*)",
  ],
}
