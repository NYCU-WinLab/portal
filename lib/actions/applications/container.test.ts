import { describe, expect, test } from "bun:test"

import {
  productionDeps,
  startApplicationProvisioner,
  startApplicationRetention,
} from "@/lib/actions/applications/container"
import {
  ADMIN,
  NOW,
  assignment,
  pending,
} from "@/lib/applications/testing/fixtures"

describe("productionDeps", () => {
  test("builds without the Keycloak setting", () => {
    const saved = process.env.KEYCLOAK_ISSUER
    delete process.env.KEYCLOAK_ISSUER
    try {
      expect(() => productionDeps()).not.toThrow()
    } finally {
      if (saved !== undefined) process.env.KEYCLOAK_ISSUER = saved
    }
  })

  describe("the forgot-password link in the approved mail", () => {
    const KEYS = [
      "KEYCLOAK_ISSUER",
      "KEYCLOAK_CLIENT_ID",
      "BETTER_AUTH_URL",
    ] as const
    async function approvedWith(env: Partial<Record<string, string>>) {
      const saved = KEYS.map((k) => [k, process.env[k]] as const)
      for (const k of KEYS) {
        if (env[k] === undefined) delete process.env[k]
        else process.env[k] = env[k]
      }
      try {
        const base = await pending()
        const t = base.accept(assignment(), base.version, ADMIN, NOW)
        if (t.kind !== "changed") throw new Error("accept did not change")
        return productionDeps().mail.approved(t.next, "a@example.com")
      } finally {
        for (const [k, v] of saved) {
          if (v === undefined) delete process.env[k]
          else process.env[k] = v
        }
      }
    }
    const site = { BETTER_AUTH_URL: "https://portal.example.test" }

    test("is built from the issuer without its trailing slash, the client id encoded", async () => {
      const mail = await approvedWith({
        ...site,
        KEYCLOAK_ISSUER: "https://sso.example.test/realms/lab/",
        KEYCLOAK_CLIENT_ID: "portal app&x",
      })
      expect(mail.text).toContain(
        "https://sso.example.test/realms/lab/login-actions/reset-credentials?client_id=portal%20app%26x"
      )
    })

    test("is missing setup without the issuer or the client id", async () => {
      for (const env of [
        { ...site, KEYCLOAK_CLIENT_ID: "portal" },
        { ...site, KEYCLOAK_ISSUER: "https://sso.example.test/realms/lab" },
      ]) {
        await expect(approvedWith(env)).rejects.toThrow(
          "KEYCLOAK_ISSUER and KEYCLOAK_CLIENT_ID must be set"
        )
      }
    })
  })
})

describe("startApplicationProvisioner", () => {
  test("startApplicationProvisioner does nothing without KEYCLOAK_PROVISIONER_*", () => {
    const id = process.env.KEYCLOAK_PROVISIONER_CLIENT_ID
    const secret = process.env.KEYCLOAK_PROVISIONER_CLIENT_SECRET
    delete process.env.KEYCLOAK_PROVISIONER_CLIENT_ID
    delete process.env.KEYCLOAK_PROVISIONER_CLIENT_SECRET
    try {
      expect(() => startApplicationProvisioner()).not.toThrow()
    } finally {
      if (id !== undefined) process.env.KEYCLOAK_PROVISIONER_CLIENT_ID = id
      if (secret !== undefined)
        process.env.KEYCLOAK_PROVISIONER_CLIENT_SECRET = secret
    }
  })

  test("the retention job starter is exported", () => {
    expect(typeof startApplicationRetention).toBe("function")
  })
})
