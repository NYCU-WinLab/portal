import { describe, expect, test } from "bun:test"

process.env.BETTER_AUTH_URL ??= "https://portal.example"
process.env.BETTER_AUTH_SECRET ??= "test-secret-test-secret-test-secret"
process.env.KEYCLOAK_ISSUER ??= "https://auth.example/realms/winlab"

const oauth = await import("@/lib/auth/mcp-oauth")

const gemini = [
  "oauth-redirect",
  "oauth-redirect-sandbox",
  "oauth-redirect-test",
].flatMap((host) =>
  ["r", "a"].map(
    (path) =>
      `https://${host}.googleusercontent.com/${path}/user_bound_custom-mcp-52daa21ec0e98956d5f21956`
  )
)
const challenge = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"

function authorizeQuery(clientId: string, redirect: string, extra = {}) {
  return new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: redirect,
    code_challenge: challenge,
    code_challenge_method: "S256",
    state: "s1",
    ...extra,
  })
}

describe("redirect URIs a dynamic client may register", () => {
  test("https, loopback http and a native app scheme", () => {
    for (const ok of [
      ...gemini,
      "https://claude.ai/api/mcp/auth_callback",
      "http://127.0.0.1:3119/callback",
      "http://localhost:8080/cb",
      "http://[::1]:9/cb",
      "cursor://anysphere.cursor-retrieval/oauth/callback",
    ])
      expect(oauth.allowedRedirect(ok)).toBe(true)
  })
  test("not plain http elsewhere, script schemes, userinfo or fragments", () => {
    for (const bad of [
      "http://evil.example/cb",
      "javascript:alert(1)",
      "data:text/html,x",
      "file:///etc/passwd",
      "https://user:pw@evil.example/cb",
      "https://evil.example/cb#x",
      "not a url",
      `https://x.example/${"a".repeat(600)}`,
      42,
    ])
      expect(oauth.allowedRedirect(bad)).toBe(false)
  })
})

describe("registration", () => {
  test("Gemini's six redirects register as one public client", () => {
    const r = oauth.register({
      client_name: "Gemini",
      redirect_uris: gemini,
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
    })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const id = r.client.client_id as string
    expect(id.length).toBeLessThan(1024)
    expect(r.client.client_secret).toBeUndefined()
    const client = oauth.findClient(id)!
    expect(client.name).toBe("Gemini")
    expect(client.redirects).toEqual(gemini)
    expect(client.trusted).toEqual([])
  })
  test("a confidential client gets a secret that authenticates it", () => {
    const r = oauth.register({
      redirect_uris: ["https://app.example/cb"],
      token_endpoint_auth_method: "client_secret_basic",
    })
    if (!r.ok) throw new Error(r.error)
    const id = r.client.client_id as string
    const secret = r.client.client_secret as string
    const basic = (s: string) =>
      new Request("https://portal.example/oauth/token", {
        headers: {
          authorization: `Basic ${Buffer.from(`${encodeURIComponent(id)}:${s}`).toString("base64")}`,
        },
      })
    expect(oauth.authenticate(basic(secret), new URLSearchParams())?.id).toBe(
      id
    )
    expect(oauth.authenticate(basic("wrong"), new URLSearchParams())).toBeNull()
    // client_secret_basic means the header, not the form.
    expect(
      oauth.authenticate(
        new Request("https://portal.example/oauth/token"),
        new URLSearchParams({ client_id: id, client_secret: secret })
      )
    ).toBeNull()
  })
  test("bad metadata is refused", () => {
    expect(oauth.register({ redirect_uris: [] }).ok).toBe(false)
    expect(
      oauth.register({ redirect_uris: ["http://evil.example/cb"] }).ok
    ).toBe(false)
    expect(
      oauth.register({ redirect_uris: [...gemini, "javascript:x"] }).ok
    ).toBe(false)
    expect(
      oauth.register({
        redirect_uris: ["https://a.example/cb"],
        token_endpoint_auth_method: "private_key_jwt",
      }).ok
    ).toBe(false)
    expect(
      oauth.register({
        redirect_uris: ["https://a.example/cb"],
        grant_types: ["client_credentials"],
      }).ok
    ).toBe(false)
    expect(oauth.register(null).ok).toBe(false)
  })
})

describe("client ids", () => {
  test("a tampered or foreign id is no client", () => {
    const r = oauth.register({ redirect_uris: ["https://a.example/cb"] })
    if (!r.ok) throw new Error(r.error)
    const id = r.client.client_id as string
    const flipped =
      id.slice(0, -2) + (id.at(-2) === "A" ? "B" : "A") + id.at(-1)
    expect(oauth.findClient(flipped)).toBeNull()
    expect(
      oauth.findClient(
        "pmc_" + oauth.seal("code", { n: "x", r: [], m: "none" })
      )
    ).toBeNull()
    expect(oauth.findClient("someone-else")).toBeNull()
  })
  test("portal-mcp keeps its fixed redirects and Gemini's relay", () => {
    const preset = oauth.findClient("portal-mcp")!
    expect(preset.trusted).toContain("http://localhost:3118/callback")
    expect(oauth.clientRedirect(preset, gemini[0])).toBe(true)
    expect(oauth.clientRedirect(preset, "http://localhost:9999/callback")).toBe(
      false
    )
    expect(
      oauth.clientRedirect(
        preset,
        "https://oauth-redirect.googleusercontent.com.evil.example/r/x"
      )
    ).toBe(false)
  })
})

describe("authorization requests", () => {
  const r = oauth.register({ redirect_uris: ["https://a.example/cb"] })
  if (!r.ok) throw new Error(r.error)
  const id = r.client.client_id as string
  test("a good request is a flight", () => {
    const read = oauth.readAuthorize(
      authorizeQuery(id, "https://a.example/cb", {
        resource: process.env.BETTER_AUTH_URL + "/mcp",
      })
    )
    expect("flight" in read && read.flight.r).toBe("https://a.example/cb")
  })
  test("an unregistered redirect gets no redirect", () => {
    const read = oauth.readAuthorize(authorizeQuery(id, "https://b.example/cb"))
    expect(read).toEqual({ error: "invalid_client" })
  })
  test("bad requests from a dynamic client never redirect (no open redirect)", () => {
    for (const extra of [
      { code_challenge_method: "plain" },
      { code_challenge: "short" },
      { resource: "https://other.example/mcp" },
      { response_type: "token" },
    ]) {
      const read = oauth.readAuthorize(
        authorizeQuery(id, "https://a.example/cb", extra)
      )
      expect("error" in read && read.error).toBeTruthy()
      expect("redirect" in read && read.redirect).toBeFalsy()
    }
  })
  test("portal-mcp on its fixed redirect gets errors back", () => {
    const read = oauth.readAuthorize(
      authorizeQuery("portal-mcp", "http://localhost:3118/callback", {
        code_challenge_method: "plain",
      })
    )
    expect("redirect" in read && read.redirect).toBe(
      "http://localhost:3118/callback"
    )
  })
})

describe("sealing", () => {
  test("bound to its kind and its expiry", () => {
    const text = oauth.seal("state", { a: 1 })
    expect(oauth.unseal<{ a: number; exp?: number }>("state", text)?.a).toBe(1)
    expect(oauth.unseal("consent", text)).toBeNull()
    expect(oauth.unseal("state", oauth.seal("state", { exp: 1 }))).toBeNull()
    expect(oauth.unseal("state", "!!")).toBeNull()
    for (const extra of ["A", "x", "_"])
      expect(oauth.unseal("state", text + extra)).toBeNull()
  })
  test("toClient keeps the client's query and names this issuer", () => {
    const url = new URL(
      oauth.toClient("https://a.example/cb?x=1", "s1", { code: "c" })
    )
    expect(url.searchParams.get("x")).toBe("1")
    expect(url.searchParams.get("state")).toBe("s1")
    expect(url.searchParams.get("iss")).toBe(oauth.issuer)
  })
})
