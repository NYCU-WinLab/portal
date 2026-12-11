import {
  clientCode,
  type Flight,
  fromKeycloak,
  noStore,
  logRefusal,
  sameBrowser,
  setCookie,
  toClient,
  unseal,
} from "@/lib/auth/mcp-oauth"

const restart = (why: string) => {
  logRefusal(why, 400)
  return new Response("登入請求已失效，請回到原本的應用程式重新連接。", {
    status: 400,
    headers: { ...noStore, "content-type": "text/plain; charset=utf-8" },
  })
}

// Keycloak sends the browser back here. The code goes on to the client,
// sealed to that client and its redirect.
export function GET(request: Request) {
  const query = new URL(request.url).searchParams
  const flight = unseal<Flight>("state", query.get("state"))
  if (!flight) return restart("callback: no flight")
  if (!sameBrowser(flight, request)) return restart("callback: other browser")
  if (!fromKeycloak(query.get("iss"))) return restart("callback: issuer")
  const code = query.get("code")
  const error = query.get("error")
  // Only a well-formed code goes in the log: the query is anyone's to write.
  if (!code)
    logRefusal(
      `callback: keycloak ${/^[a-z_]{1,64}$/.test(error ?? "") ? error : "error"}`,
      302
    )
  const params: Record<string, string> = code
    ? { code: clientCode(flight, code) }
    : { error: error === "access_denied" ? error : "access_denied" }
  return new Response(null, {
    status: 302,
    headers: {
      ...noStore,
      location: toClient(flight.r, flight.s, params),
      "set-cookie": setCookie("", 0),
    },
  })
}
