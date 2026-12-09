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

describe("redirect URIs a dynamic client may register (#431)", () => {
  test("hosted callbacks, loopback http and the Gemini relay", () => {
    for (const ok of [
      ...gemini,
      "https://claude.ai/api/mcp/auth_callback",
      "https://claude.com/api/mcp/auth_callback",
      "http://localhost:3118/callback",
      "http://127.0.0.1:3119/callback",
      "http://localhost:8080/cb?x=1",
      "http://[::1]:9/cb",
      "http://127.0.0.1:65535",
    ])
      expect([ok, oauth.allowedRedirect(ok)]).toEqual([ok, true])
  })
  test("every other https address, native schemes and lookalikes", () => {
    for (const bad of [
      "https://evil.example/cb",
      "https://claude.ai/api/mcp/auth_callback/x",
      "https://claude.ai/api/mcp/auth_callback?x=1",
      "https://oauth-redirect.googleusercontent.com/r/other-id",
      "https://oauth-redirect.googleusercontent.com/r/user_bound_custom-mcp-1?x=1",
      "https://oauth-redirect.googleusercontent.com/r/user_bound_custom-mcp-1#x",
      "https://oauth-redirect.googleusercontent.com:443/r/user_bound_custom-mcp-1",
      "https://oauth-redirect-prod.googleusercontent.com/r/user_bound_custom-mcp-1",
      "https://oauth-redirect.googleusercontent.com.evil.example/r/user_bound_custom-mcp-1",
      "https://evil.example/oauth-redirect.googleusercontent.com/r/user_bound_custom-mcp-1",
      "https://user@oauth-redirect.googleusercontent.com/r/user_bound_custom-mcp-1",
      "http://oauth-redirect.googleusercontent.com/r/user_bound_custom-mcp-1",
      `https://oauth-redirect.googleusercontent.com/r/user_bound_custom-mcp-${"a".repeat(520)}`,
      "http://evil.example/cb",
      "http://localhost/cb",
      "http://localhost:0/cb",
      "http://localhost:99999/cb",
      "http://user@localhost:80/cb",
      "http://localhost:3119/cb#x",
      "http://localhost.evil.example:3119/cb",
      "https://localhost:3119/cb",
      "https://203.0.113.9/cb",
      "https://portal.example/oauth/callback",
      "cursor://anysphere.cursor-retrieval/oauth/callback",
      "myapp://cb",
      "javascript:alert(1)",
      "data:text/html,x",
      "file:///etc/passwd",
      "not a url",
      `http://localhost:3119/${"a".repeat(600)}`,
      42,
    ])
      expect([bad, oauth.allowedRedirect(bad)]).toEqual([bad, false])
  })
  test("an id too long to read back is never handed out", () => {
    // Ten 512-character loopback redirects of varied CJK text do not
    // compress: the sealed id would pass unseal's 8192-character cap.
    const long = Array.from(
      { length: 10 },
      (_, i) =>
        `http://localhost:${3000 + i}/` +
        Array.from({ length: 490 }, (_, j) =>
          String.fromCodePoint(0x4e00 + ((i * 977 + j * 7919) % 20000))
        ).join("")
    )
    expect(long.every(oauth.allowedRedirect)).toBe(true)
    expect(oauth.register({ redirect_uris: long })).toEqual({
      ok: false,
      error: "invalid_redirect_uri",
    })
  })
  test("one refused redirect refuses the whole registration", () => {
    expect(
      oauth.register({ redirect_uris: [...gemini, "https://evil.example/cb"] })
    ).toEqual({ ok: false, error: "invalid_redirect_uri" })
    expect(
      oauth.register({ redirect_uris: [...gemini, ...gemini.slice(0, 5)] }).ok
    ).toBe(false)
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
      redirect_uris: ["http://127.0.0.1:3119/cb"],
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
        redirect_uris: gemini,
        token_endpoint_auth_method: "private_key_jwt",
      }).ok
    ).toBe(false)
    expect(
      oauth.register({
        redirect_uris: ["http://127.0.0.1:3119/cb"],
        grant_types: ["client_credentials"],
      }).ok
    ).toBe(false)
    expect(oauth.register(null).ok).toBe(false)
  })
})

describe("client ids", () => {
  test("a tampered or foreign id is no client", () => {
    const r = oauth.register({ redirect_uris: ["http://127.0.0.1:3119/cb"] })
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
  test("an id registered before #431 with a refused redirect is no client", () => {
    for (const r of [
      ["https://evil.example/cb"],
      [...gemini, "cursor://anysphere.cursor-retrieval/oauth/callback"],
      [],
    ]) {
      const id = "pmc_" + oauth.seal("client", { n: "old", r, m: "none" })
      expect(oauth.findClient(id)).toBeNull()
      expect(
        oauth.authenticate(
          new Request("https://portal.example/oauth/token"),
          new URLSearchParams({ client_id: id })
        )
      ).toBeNull()
      expect(oauth.readAuthorize(authorizeQuery(id, r[0] ?? ""))).toEqual({
        error: "invalid_client",
      })
    }
    const kept =
      "pmc_" + oauth.seal("client", { n: "old", r: gemini, m: "none" })
    expect(oauth.findClient(kept)?.redirects).toEqual(gemini)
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
    expect(
      oauth.clientRedirect(
        preset,
        "https://oauth-redirect.googleusercontent.com/r/not-a-user-bound-id"
      )
    ).toBe(false)
  })
})

describe("authorization requests", () => {
  const r = oauth.register({ redirect_uris: ["http://127.0.0.1:3119/cb"] })
  if (!r.ok) throw new Error(r.error)
  const id = r.client.client_id as string
  test("a good request is a flight", () => {
    const read = oauth.readAuthorize(
      authorizeQuery(id, "http://127.0.0.1:3119/cb", {
        resource: process.env.BETTER_AUTH_URL + "/mcp",
      })
    )
    expect("flight" in read && read.flight.r).toBe("http://127.0.0.1:3119/cb")
  })
  test("an unregistered redirect gets no redirect", () => {
    const read = oauth.readAuthorize(
      authorizeQuery(id, "http://127.0.0.1:3120/cb")
    )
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
        authorizeQuery(id, "http://127.0.0.1:3119/cb", extra)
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
      oauth.toClient("http://127.0.0.1:3119/cb?x=1", "s1", { code: "c" })
    )
    expect(url.searchParams.get("x")).toBe("1")
    expect(url.searchParams.get("state")).toBe("s1")
    expect(url.searchParams.get("iss")).toBe(oauth.issuer)
  })
})
