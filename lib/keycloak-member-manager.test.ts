import { afterEach, beforeEach, describe, expect, test } from "bun:test"

import {
  adminClientConfigured,
  forgetDirectoryCaches,
  keycloakReader,
  labCohortYears,
} from "@/lib/keycloak"

const realFetch = globalThis.fetch

const envKeys = [
  "KEYCLOAK_ISSUER",
  "KEYCLOAK_CLIENT_ID",
  "KEYCLOAK_CLIENT_SECRET",
  "KEYCLOAK_ADMIN_CLIENT_ID",
  "KEYCLOAK_ADMIN_CLIENT_SECRET",
] as const

const savedEnv: Partial<Record<(typeof envKeys)[number], string | undefined>> =
  {}

beforeEach(() => {
  for (const key of envKeys) savedEnv[key] = process.env[key]
  process.env.KEYCLOAK_ISSUER = "https://keycloak.test/realms/winlab"
  process.env.KEYCLOAK_CLIENT_ID = "portal-login"
  process.env.KEYCLOAK_CLIENT_SECRET = "login-secret"
  forgetDirectoryCaches()
})

afterEach(() => {
  globalThis.fetch = realFetch
  for (const key of envKeys) {
    if (savedEnv[key] === undefined) delete process.env[key]
    else process.env[key] = savedEnv[key]
  }
  forgetDirectoryCaches()
})

describe("adminClientConfigured & M2M client separation", () => {
  test("requires KEYCLOAK_ADMIN_CLIENT_* and prefers it over KEYCLOAK_CLIENT_*", async () => {
    delete process.env.KEYCLOAK_ADMIN_CLIENT_ID
    delete process.env.KEYCLOAK_ADMIN_CLIENT_SECRET
    expect(adminClientConfigured()).toBe(false)

    process.env.KEYCLOAK_ADMIN_CLIENT_ID = "portal-service"
    process.env.KEYCLOAK_ADMIN_CLIENT_SECRET = "service-secret"
    expect(adminClientConfigured()).toBe(true)

    let tokenBody = ""
    globalThis.fetch = (async (input: string | URL | Request, init) => {
      const url = String(input)
      if (url.endsWith("/protocol/openid-connect/token")) {
        tokenBody = String(init?.body ?? "")
        return Response.json({ access_token: "tok", expires_in: 3600 })
      }
      if (url.includes("/group-by-path/lab-member/116")) {
        return Response.json({ id: "g-116" })
      }
      if (url.endsWith("/users/u1/groups/g-116") && init?.method === "PUT") {
        return new Response(null, { status: 403 })
      }
      if (url.endsWith("/users/u1")) {
        return Response.json({ username: "alice", enabled: true })
      }
      if (url.endsWith("/users/u1/groups")) {
        return Response.json([{ path: "/lab-member/master" }])
      }
      return new Response(null, { status: 404 })
    }) as typeof fetch

    const res = await keycloakReader().joinGroup("u1", "/lab-member/116")
    expect(res).toBe("group_forbidden")
    expect(tokenBody).toContain("client_id=portal-service")
    expect(tokenBody).not.toContain("portal-login")
  })
})

describe("labCohortYears", () => {
  test("returns 3-digit cohorts sorted newest first and resets on forgetDirectoryCaches", async () => {
    let calls = 0
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = String(input)
      if (url.endsWith("/protocol/openid-connect/token")) {
        return Response.json({ access_token: "tok", expires_in: 3600 })
      }
      if (url.includes("/group-by-path/lab-member")) {
        return Response.json({ id: "root" })
      }
      if (url.includes("/groups/root/children")) {
        calls++
        return Response.json([
          { id: "1", name: "master" },
          { id: "2", name: "112" },
          { id: "3", name: "115" },
          { id: "4", name: "114" },
          { id: "5", name: "alumni" },
        ])
      }
      return new Response(null, { status: 404 })
    }) as typeof fetch

    expect(await labCohortYears()).toEqual([115, 114, 112])
    expect(await labCohortYears()).toEqual([115, 114, 112])
    expect(calls).toBe(1)

    forgetDirectoryCaches()
    await labCohortYears()
    expect(calls).toBe(2)
  })
})
