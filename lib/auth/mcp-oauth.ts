import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
} from "node:crypto"
import { deflateRawSync, inflateRawSync } from "node:zlib"

import { mcpResource } from "@/lib/auth/resource"

export { mcpResource }

// The portal is the OAuth authorization server MCP clients see, in front of
// Keycloak. Keycloak keeps its registration closed, so a client that only
// follows the MCP spec (PRM, then RFC 8414 metadata, then dynamic client
// registration) registers here instead. Every sign-in goes on to Keycloak
// with the one public client portal-mcp, and the tokens a client gets are
// Keycloak's own: /mcp checks them exactly as before.
//
// Nothing is stored. A client id, the sign-in in flight and the code a
// client redeems are each sealed (AES-256-GCM, key from BETTER_AUTH_SECRET),
// so registration cannot fill a table. Keycloak keeps codes single-use and
// checks the client's PKCE verifier itself.

export const origin = new URL(mcpResource).origin
export const issuer = origin
export const callbackUrl = `${origin}/oauth/callback`
// __Host-: no other *.winlab.tw site can set or shadow it. Plain http (a
// local test) cannot carry the prefix.
export const cookieName = origin.startsWith("https:")
  ? "__Host-portal-mcp-oauth"
  : "portal-mcp-oauth"

const keycloakIssuer = () => process.env.KEYCLOAK_ISSUER!
export const upstreamClient = () =>
  process.env.KEYCLOAK_MCP_CLIENT_ID?.trim() || "portal-mcp"
// offline_access keeps a client signed in past Keycloak's 30-minute idle
// timeout; without it a refresh token dies with the SSO session.
const upstreamScope = "openid offline_access"

// ── Sealing ──────────────────────────────────────────────────────────────

type Kind = "client" | "consent" | "state" | "code"
let keys: (Record<Kind, Buffer> & { mac: Buffer }) | null = null
function key() {
  if (keys) return keys
  const secret = process.env.BETTER_AUTH_SECRET
  if (!secret) throw new Error("BETTER_AUTH_SECRET is not set")
  const derive = (info: string) =>
    Buffer.from(hkdfSync("sha256", secret, "", info, 32))
  // One key per kind: a value sealed for one use never opens as another.
  keys = {
    client: derive("portal mcp oauth client v1"),
    consent: derive("portal mcp oauth consent v1"),
    state: derive("portal mcp oauth state v1"),
    code: derive("portal mcp oauth code v1"),
    mac: derive("portal mcp oauth client secret v1"),
  }
  return keys
}

/** value, encrypted and bound to its kind, as base64url. */
export function seal(kind: Kind, value: object): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv("aes-256-gcm", key()[kind], iv)
  cipher.setAAD(Buffer.from(kind))
  const body = Buffer.concat([
    cipher.update(deflateRawSync(Buffer.from(JSON.stringify(value)))),
    cipher.final(),
  ])
  return Buffer.concat([iv, body, cipher.getAuthTag()]).toString("base64url")
}

/** What seal(kind, …) made, or null for anything else, tampered or expired. */
export function unseal<T extends { exp?: number }>(
  kind: Kind,
  text: string | null | undefined
): T | null {
  if (!text || text.length > 8192 || !/^[A-Za-z0-9_-]+$/.test(text)) return null
  const raw = Buffer.from(text, "base64url")
  // Only the one encoding seal made: base64url can carry spare bits.
  if (raw.length < 29 || raw.toString("base64url") !== text) return null
  try {
    const decipher = createDecipheriv(
      "aes-256-gcm",
      key()[kind],
      raw.subarray(0, 12)
    )
    decipher.setAAD(Buffer.from(kind))
    decipher.setAuthTag(raw.subarray(raw.length - 16))
    const plain = Buffer.concat([
      decipher.update(raw.subarray(12, raw.length - 16)),
      decipher.final(),
    ])
    const value = JSON.parse(
      inflateRawSync(plain, { maxOutputLength: 65536 }).toString()
    ) as T
    if (typeof value !== "object" || value === null) return null
    if (value.exp !== undefined && value.exp < now()) return null
    return value
  } catch {
    return null
  }
}

const now = () => Math.floor(Date.now() / 1000)
export const digest = (value: string) =>
  createHash("sha256").update(value).digest("base64url")
export const sameText = (a: string, b: string) => {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

// ── Clients ──────────────────────────────────────────────────────────────

export type AuthMethod = "none" | "client_secret_basic" | "client_secret_post"
export type Client = {
  id: string
  name: string
  redirects: string[]
  method: AuthMethod
  // A redirect the person is not asked about (portal-mcp's fixed ones).
  trusted: string[]
}

// Google's relay for Gemini connectors: three hosts, /r/ or /a/ and a
// per-person id (developers.google.com/connected-apps/mcp/oauth). Matched
// on the raw string, before any URL parsing could drop a ":443".
const geminiRelay =
  /^https:\/\/oauth-redirect(?:-sandbox|-test)?\.googleusercontent\.com\/[ra]\/user_bound_custom-mcp-(?:\w|-)+$/

// Hosted callbacks the lab set up, matched exactly: claude.ai's connector
// (it sends both hosts), Muse, Meta's assistant (issue 434: agent.meta.ai
// forwards to muse.ai, both Meta's), and the lab plugin's fixed loopback
// port. These only let a client register: its sign-in still asks on the
// consent page, which names the client and the redirect's host.
const claudeCallbacks = [
  "https://claude.ai/api/mcp/auth_callback",
  "https://claude.com/api/mcp/auth_callback",
]
const museCallbacks = [
  "https://agent.meta.ai/api/hatch/oauth/callback",
  "https://muse.ai/api/hatch/oauth/callback",
]
const hosted = new Set([
  ...claudeCallbacks,
  ...museCallbacks,
  "http://localhost:3118/callback",
])

// portal-mcp, the client the lab plugin and the claude.ai team connector
// already name. Its fixed redirects match the Keycloak client (NYCU-WinLab/
// pki keycloak/mcp/portal-mcp.json) and sign in without a question, as they
// did straight at Keycloak. A Gemini connector set up by hand with this id
// still works, after the consent page.
const presetClient = (): Client => {
  const trusted = [
    "http://localhost:3118/callback",
    "https://claude.ai/api/mcp/auth_callback",
  ]
  return {
    id: upstreamClient(),
    name: "Claude",
    redirects: trusted,
    method: "none",
    trusted,
  }
}

/** A loopback redirect (RFC 8252 7.3): plain http on this machine with a
 * port, no userinfo or fragment. */
function loopbackRedirect(value: string) {
  const port = value.match(
    /^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):([0-9]{1,5})(?:[/?][^#]*)?$/
  )?.[1]
  if (!port || Number(port) < 1 || Number(port) > 65535) return false
  try {
    new URL(value)
    return true
  } catch {
    return false
  }
}

/** A redirect URI a dynamic client may register (issues 431, 434): a hosted
 * callback (exact: Claude, Muse), loopback http, or the Gemini relay. Every other https address and
 * every native app scheme is refused, so a sign-in never goes to an address
 * nobody set up. The consent page still shows where it goes. */
export function allowedRedirect(value: unknown): value is string {
  // 512 keeps ten of them inside a sealed client id.
  if (typeof value !== "string" || value.length > 512) return false
  return hosted.has(value) || loopbackRedirect(value) || geminiRelay.test(value)
}

type SealedClient = { n: string; r: string[]; m: AuthMethod; exp?: number }
const clientPrefix = "pmc_"

/** The client behind a client_id, or null. */
export function findClient(id: string | null | undefined): Client | null {
  if (!id) return null
  if (id === upstreamClient()) return presetClient()
  if (!id.startsWith(clientPrefix)) return null
  const sealed = unseal<SealedClient>("client", id.slice(clientPrefix.length))
  // An id registered before issue 431 carries its redirects sealed inside and
  // never expires: one with a redirect the rule now refuses is no client,
  // for sign-in, refresh and revocation alike.
  if (
    !sealed ||
    !Array.isArray(sealed.r) ||
    sealed.r.length < 1 ||
    !sealed.r.every(allowedRedirect)
  )
    return null
  return {
    id,
    name: sealed.n,
    redirects: sealed.r,
    method: sealed.m,
    trusted: [],
  }
}

/** Whether redirect is one this client may use. */
export function clientRedirect(client: Client, redirect: string) {
  if (client.redirects.includes(redirect)) return true
  return client.id === upstreamClient() && geminiRelay.test(redirect)
}

export const clientSecret = (id: string) =>
  createHmac("sha256", key().mac).update(id).digest("base64url")

/** RFC 7591 registration: the response, or an error code. */
export function register(
  body: unknown
):
  { ok: true; client: Record<string, unknown> } | { ok: false; error: string } {
  if (typeof body !== "object" || body === null || Array.isArray(body))
    return { ok: false, error: "invalid_client_metadata" }
  const data = body as Record<string, unknown>
  const redirects = data.redirect_uris
  if (
    !Array.isArray(redirects) ||
    redirects.length < 1 ||
    redirects.length > 10 ||
    !redirects.every(allowedRedirect)
  )
    return { ok: false, error: "invalid_redirect_uri" }
  const method = (data.token_endpoint_auth_method ?? "none") as AuthMethod
  if (!["none", "client_secret_basic", "client_secret_post"].includes(method))
    return { ok: false, error: "invalid_client_metadata" }
  const grants = data.grant_types ?? ["authorization_code"]
  if (
    !Array.isArray(grants) ||
    !grants.every((g) => g === "authorization_code" || g === "refresh_token")
  )
    return { ok: false, error: "invalid_client_metadata" }
  const responses = data.response_types ?? ["code"]
  if (!Array.isArray(responses) || !responses.every((r) => r === "code"))
    return { ok: false, error: "invalid_client_metadata" }
  const name =
    typeof data.client_name === "string" && data.client_name.trim()
      ? [...data.client_name.trim()].slice(0, 80).join("")
      : "MCP client"
  const id =
    clientPrefix +
    seal("client", { n: name, r: redirects, m: method } satisfies SealedClient)
  // unseal reads at most 8192 characters: never hand out an id it cannot.
  if (id.length - clientPrefix.length > 8192)
    return { ok: false, error: "invalid_redirect_uri" }
  return {
    ok: true,
    client: {
      client_id: id,
      client_id_issued_at: now(),
      ...(method === "none"
        ? {}
        : { client_secret: clientSecret(id), client_secret_expires_at: 0 }),
      client_name: name,
      redirect_uris: redirects,
      token_endpoint_auth_method: method,
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
    },
  }
}

/** The client a token or revocation request authenticates as, or null:
 * client_secret_basic, client_secret_post or a public client's id. */
export function authenticate(request: Request, form: URLSearchParams) {
  let id = form.get("client_id")
  let secret = form.get("client_secret")
  const basic = request.headers
    .get("authorization")
    ?.match(/^Basic\s+([A-Za-z0-9+/=]+)$/i)?.[1]
  if (basic) {
    const text = Buffer.from(basic, "base64").toString()
    const colon = text.indexOf(":")
    if (colon < 0) return null
    try {
      id = decodeURIComponent(text.slice(0, colon).replace(/\+/g, " "))
      secret = decodeURIComponent(text.slice(colon + 1).replace(/\+/g, " "))
    } catch {
      return null
    }
    if (form.has("client_id") && form.get("client_id") !== id) return null
  }
  const client = findClient(id)
  if (!client) return null
  if (client.method !== "none") {
    if (!secret || !sameText(secret, clientSecret(client.id))) return null
    if (client.method === "client_secret_basic" && !basic) return null
  }
  return client
}

// ── The sign-in in flight ────────────────────────────────────────────────

/** One sign-in, from the client's authorization request to its code. */
export type Flight = {
  c: string // digest of the client id
  n: string // client name, for the consent page
  r: string // the client's redirect URI
  s: string // the client's state
  p: string // the client's PKCE S256 challenge
  b: string // digest of this browser's cookie
  exp: number
}

/** An authorization request checked against the spec: the flight, or why not. */
export function readAuthorize(
  query: URLSearchParams
):
  | { client: Client; flight: Omit<Flight, "b" | "exp"> }
  | { error: string; redirect?: string; state?: string } {
  // Before the consent page, an error goes back to the client only on a
  // redirect the lab set up: otherwise anyone could register a client and
  // use this site to bounce people to any address (RFC 9700 4.11.2).
  const client = findClient(query.get("client_id"))
  const redirect = query.get("redirect_uri") ?? ""
  // Without a known client and redirect, nothing goes back to a client.
  if (!client || !clientRedirect(client, redirect))
    return { error: "invalid_client" }
  const state = query.get("state") ?? ""
  const back = client.trusted.includes(redirect) ? { redirect, state } : {}
  const resources = query.getAll("resource")
  if (query.get("response_type") !== "code")
    return { error: "unsupported_response_type", ...back }
  if (
    query.get("code_challenge_method") !== "S256" ||
    !/^[A-Za-z0-9_-]{43}$/.test(query.get("code_challenge") ?? "") ||
    resources.length > 1 ||
    (resources.length === 1 && resources[0] !== mcpResource) ||
    state.length > 2048
  )
    return { error: "invalid_request", ...back }
  return {
    client,
    flight: {
      c: digest(client.id),
      n: client.name,
      r: redirect,
      s: state,
      p: query.get("code_challenge")!,
    },
  }
}

/** Where a redirect sends the person's access, in their words, for the
 * consent page: an https redirect by its host. */
export function destination(redirect: string) {
  const url = new URL(redirect)
  if (url.protocol === "http:") return "這台電腦上的程式"
  if (url.protocol === "https:") return url.hostname
  return url.protocol.slice(0, -1)
}

export const newCookie = () => randomBytes(32).toString("base64url")
export const flightFor = (
  flight: Omit<Flight, "b" | "exp">,
  cookie: string,
  seconds: number
): Flight => ({ ...flight, b: digest(cookie), exp: now() + seconds })

/** The browser that started the flight is the one finishing it. */
export function sameBrowser(flight: Flight, request: Request) {
  const cookie = readCookie(request)
  return !!cookie && sameText(digest(cookie), flight.b)
}

function readCookie(request: Request) {
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const [name, ...rest] = part.trim().split("=")
    if (name === cookieName) return rest.join("=")
  }
  return null
}

export const setCookie = (value: string, seconds: number) =>
  `${cookieName}=${value}; Path=/; Max-Age=${seconds}; HttpOnly; SameSite=Lax${
    origin.startsWith("https:") ? "; Secure" : ""
  }`

/** Keycloak's sign-in for this flight, with the client's own PKCE challenge. */
export function keycloakAuthorize(flight: Flight) {
  const params = new URLSearchParams({
    client_id: upstreamClient(),
    redirect_uri: callbackUrl,
    response_type: "code",
    scope: upstreamScope,
    state: seal("state", flight),
    code_challenge: flight.p,
    code_challenge_method: "S256",
  })
  return `${keycloakIssuer()}/protocol/openid-connect/auth?${params}`
}

/** The browser back to the client with params, its state and this issuer. */
export function toClient(
  redirect: string,
  state: string,
  params: Record<string, string>
) {
  const url = new URL(redirect)
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v)
  if (state) url.searchParams.set("state", state)
  url.searchParams.set("iss", issuer)
  return url.toString()
}

/** Keycloak said where the browser came back from (RFC 9207). */
export const fromKeycloak = (iss: string | null) => iss === keycloakIssuer()

/** The code a client redeems: Keycloak's code, bound to the client and its
 * redirect. Keycloak's own lifespan still applies. */
export const clientCode = (flight: Flight, code: string) =>
  seal("code", { k: code, c: flight.c, r: flight.r, exp: now() + 300 })

export type SealedCode = { k: string; c: string; r: string; exp: number }

// ── Keycloak's token endpoint ────────────────────────────────────────────

const oauthErrorCode = /^[a-z_]{1,64}$/

/** A POST to Keycloak as portal-mcp; the answer as this server gives it. */
export async function upstream(
  endpoint: "token" | "revoke",
  values: Record<string, string>
): Promise<Response> {
  let response: Response
  try {
    response = await fetch(
      `${keycloakIssuer()}/protocol/openid-connect/${endpoint}`,
      {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ ...values, client_id: upstreamClient() }),
        signal: AbortSignal.timeout(10_000),
      }
    )
  } catch {
    return oauthError("temporarily_unavailable", 503)
  }
  if (endpoint === "revoke")
    return response.ok
      ? Response.json({}, { headers: noStore })
      : oauthError("temporarily_unavailable", 503)
  const body = (await response.json().catch(() => null)) as Record<
    string,
    unknown
  > | null
  if (response.status === 200 && typeof body?.access_token === "string")
    return Response.json(body, { headers: { ...noStore, pragma: "no-cache" } })
  // Keycloak's refusal, by code only: its description can name a member.
  if (
    response.status >= 400 &&
    response.status < 500 &&
    typeof body?.error === "string" &&
    oauthErrorCode.test(body.error)
  ) {
    const code =
      body.error === "unauthorized_client" ? "invalid_grant" : body.error
    return oauthError(code, 400)
  }
  console.warn("mcp oauth: keycloak token endpoint answered", response.status)
  return oauthError("temporarily_unavailable", 503)
}

export const noStore = { "cache-control": "no-store" }

/** A request body up to 64 KB, or null: no endpoint here needs more. It
 * stops reading at the limit, with or without a content-length. */
export async function smallBody(request: Request) {
  const limit = 65536
  if (Number(request.headers.get("content-length") ?? 0) > limit) return null
  if (!request.body) return ""
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > limit) {
        await reader.cancel()
        return null
      }
      chunks.push(value)
    }
  } catch {
    return null
  }
  return Buffer.concat(chunks).toString()
}
/** An OAuth error answer, logged by its code: a sign-in that fails leaves a
 * line to find it by (no client id, token or member, only the code). */
export function oauthError(error: string, status = 400) {
  logRefusal(error, status)
  return Response.json({ error }, { status, headers: noStore })
}
export const logRefusal = (error: string, status: number | string) =>
  console.warn("mcp oauth: refused", error, status)

/** RFC 8414 metadata for this issuer. */
export const serverMetadata = () => ({
  issuer,
  authorization_endpoint: `${origin}/oauth/authorize`,
  token_endpoint: `${origin}/oauth/token`,
  registration_endpoint: `${origin}/oauth/register`,
  revocation_endpoint: `${origin}/oauth/revoke`,
  response_types_supported: ["code"],
  response_modes_supported: ["query"],
  grant_types_supported: ["authorization_code", "refresh_token"],
  code_challenge_methods_supported: ["S256"],
  token_endpoint_auth_methods_supported: [
    "none",
    "client_secret_basic",
    "client_secret_post",
  ],
  revocation_endpoint_auth_methods_supported: [
    "none",
    "client_secret_basic",
    "client_secret_post",
  ],
  scopes_supported: ["openid", "offline_access"],
  authorization_response_iss_parameter_supported: true,
})
