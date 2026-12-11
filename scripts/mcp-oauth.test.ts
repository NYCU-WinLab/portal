import { describe, expect, test } from "bun:test"
import type { Flight } from "@/lib/auth/mcp-oauth"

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

describe("Muse, Meta's assistant (#434)", () => {
  const muse = "https://agent.meta.ai/api/hatch/oauth/callback"
  const museAlt = "https://muse.ai/api/hatch/oauth/callback"
  const museBody = {
    client_name: "Muse",
    redirect_uris: [muse],
    token_endpoint_auth_method: "none",
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
  }

  test("its two callbacks register, exactly", () => {
    expect(oauth.allowedRedirect(muse)).toBe(true)
    expect(oauth.allowedRedirect(museAlt)).toBe(true)
    const r = oauth.register({ ...museBody, redirect_uris: [muse, museAlt] })
    expect(r.ok).toBe(true)
  })
  test("near-misses and other https addresses are refused", () => {
    for (const bad of [
      "https://example.com/callback",
      "https://agent.meta.ai.evil.com/api/hatch/oauth/callback",
      "https://evil.com/agent.meta.ai/api/hatch/oauth/callback",
      "http://agent.meta.ai/api/hatch/oauth/callback",
      "https://agent.meta.ai/api/hatch/oauth/callback/",
      "https://agent.meta.ai/api/hatch/oauth/callback?x=1",
      "https://agent.meta.ai/api/hatch/oauth/callback#x",
      "https://agent.meta.ai:443/api/hatch/oauth/callback",
      "https://user@agent.meta.ai/api/hatch/oauth/callback",
      "https://AGENT.META.AI/api/hatch/oauth/callback",
      "https://agent.meta.ai/api/hatch/oauth/other",
      "https://agent.meta.ai/api/hatch/oauth",
      "https://meta.ai/api/hatch/oauth/callback",
      "https://evil.meta.ai/api/hatch/oauth/callback",
      "https://www.muse.ai/api/hatch/oauth/callback",
    ]) {
      expect([bad, oauth.allowedRedirect(bad)]).toEqual([bad, false])
      expect(oauth.register({ ...museBody, redirect_uris: [bad] })).toEqual({
        ok: false,
        error: "invalid_redirect_uri",
      })
    }
    expect(
      oauth.register({ ...museBody, redirect_uris: [muse, "https://e.com/c"] })
    ).toEqual({ ok: false, error: "invalid_redirect_uri" })
  })
  test("portal-mcp does not take it: Muse registers its own client", () => {
    const preset = oauth.findClient("portal-mcp")!
    expect(oauth.clientRedirect(preset, muse)).toBe(false)
    expect(preset.trusted).not.toContain(muse)
  })
  test("the consent page names the client and agent.meta.ai", () => {
    expect(oauth.destination(muse)).toBe("agent.meta.ai")
    expect(oauth.destination(museAlt)).toBe("muse.ai")
  })

  test("sign-in with PKCE, end to end, with Keycloak simulated", async () => {
    const { GET: authorize } = await import("@/app/oauth/authorize/route")
    const { POST: approve } = await import("@/app/oauth/approve/route")
    const { GET: callback } = await import("@/app/oauth/callback/route")
    const { POST: token } = await import("@/app/oauth/token/route")
    const site = oauth.origin

    const r = oauth.register(museBody)
    if (!r.ok) throw new Error(r.error)
    const id = r.client.client_id as string
    expect(r.client.client_secret).toBeUndefined()
    expect(oauth.findClient(id)?.trusted).toEqual([])

    // 1. Authorize: a Muse client always goes to the consent page first.
    const start = authorize(
      new Request(
        `${site}/oauth/authorize?${authorizeQuery(id, muse, {
          resource: oauth.mcpResource,
          scope: "openid offline_access",
        })}`
      )
    )
    expect(start.status).toBe(302)
    const consent = new URL(start.headers.get("location")!, site)
    expect(consent.pathname).toBe("/oauth/consent")
    const cookie = start.headers.get("set-cookie")!.split(";")[0]
    const flight = oauth.unseal<Flight>(
      "consent",
      consent.searchParams.get("t")
    )
    expect(flight?.n).toBe("Muse")
    expect(flight?.r).toBe(muse)

    // 2. The person allows it: on to Keycloak, as portal-mcp, with Muse's
    // own PKCE challenge and this site's callback.
    const allowed = await approve(
      new Request(`${site}/oauth/approve`, {
        method: "POST",
        headers: {
          origin: site,
          cookie,
          "content-type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
          t: consent.searchParams.get("t")!,
          allow: "yes",
        }).toString(),
      })
    )
    expect(allowed.status).toBe(303)
    const kc = new URL(allowed.headers.get("location")!)
    expect(kc.origin + kc.pathname).toBe(
      `${process.env.KEYCLOAK_ISSUER}/protocol/openid-connect/auth`
    )
    expect(kc.searchParams.get("client_id")).toBe("portal-mcp")
    expect(kc.searchParams.get("redirect_uri")).toBe(oauth.callbackUrl)
    expect(kc.searchParams.get("code_challenge")).toBe(challenge)

    // 3. Keycloak comes back: the browser goes to Muse with a sealed code.
    const back = callback(
      new Request(
        `${oauth.callbackUrl}?${new URLSearchParams({
          state: kc.searchParams.get("state")!,
          code: "kc-code-1",
          iss: process.env.KEYCLOAK_ISSUER!,
        })}`,
        { headers: { cookie } }
      )
    )
    expect(back.status).toBe(302)
    const toMuse = new URL(back.headers.get("location")!)
    expect(toMuse.origin + toMuse.pathname).toBe(muse)
    expect(toMuse.searchParams.get("state")).toBe("s1")
    expect(toMuse.searchParams.get("iss")).toBe(oauth.issuer)
    const code = toMuse.searchParams.get("code")!

    // 4. Muse redeems the code with its verifier; Keycloak gets the
    // verifier to check against the challenge it was given.
    const sent: URLSearchParams[] = []
    const realFetch = globalThis.fetch
    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      sent.push(new URLSearchParams(String(init?.body)))
      return Response.json({
        access_token: "at",
        refresh_token: "rt",
        token_type: "Bearer",
      })
    }) as typeof fetch
    const verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"
    const redeem = (form: Record<string, string>) =>
      token(
        new Request(`${site}/oauth/token`, {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams(form).toString(),
        })
      )
    const good = {
      grant_type: "authorization_code",
      client_id: id,
      code,
      redirect_uri: muse,
      code_verifier: verifier,
      resource: oauth.mcpResource,
    }
    try {
      // Wrong redirect, another client, or no verifier: refused here.
      const other = oauth.register(museBody)
      if (!other.ok) throw new Error(other.error)
      for (const bad of [
        { redirect_uri: museAlt },
        { client_id: other.client.client_id as string },
        { code_verifier: "" },
      ]) {
        const res = await redeem({ ...good, ...bad })
        expect(res.status).toBeGreaterThanOrEqual(400)
      }
      expect(sent).toHaveLength(0)

      const res = await redeem(good)
      expect(res.status).toBe(200)
      expect(
        ((await res.json()) as { access_token: string }).access_token
      ).toBe("at")
      expect(sent).toHaveLength(1)
      expect(sent[0].get("client_id")).toBe("portal-mcp")
      expect(sent[0].get("code")).toBe("kc-code-1")
      expect(sent[0].get("code_verifier")).toBe(verifier)
      expect(sent[0].get("redirect_uri")).toBe(oauth.callbackUrl)

      // Refresh goes the same way.
      const refreshed = await redeem({
        grant_type: "refresh_token",
        client_id: id,
        refresh_token: "rt",
      })
      expect(refreshed.status).toBe(200)
      expect(sent[1].get("grant_type")).toBe("refresh_token")
    } finally {
      globalThis.fetch = realFetch
    }
  })
})

describe("discovery for a client that cached an old issuer", () => {
  test("every issuer path names this server, /api/auth included", async () => {
    const asRoute =
      await import("@/app/.well-known/oauth-authorization-server/[[...issuer]]/route")
    const oidcRoute =
      await import("@/app/.well-known/openid-configuration/[[...issuer]]/route")
    for (const get of [asRoute.GET, oidcRoute.GET]) {
      const body = await get().json()
      expect(body.issuer).toBe("https://portal.example")
      expect(body.authorization_endpoint).toBe(
        "https://portal.example/oauth/authorize"
      )
      expect(body.token_endpoint).toBe("https://portal.example/oauth/token")
    }
  })
})
