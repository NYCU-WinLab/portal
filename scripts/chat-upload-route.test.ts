import { beforeEach, expect, mock, test } from "bun:test"
import { readFile } from "node:fs/promises"

import type { Actor } from "@/lib/actions/define"
import { MAX_ATTACHMENT_BYTES } from "@/lib/chat/attachment-media"

// PUT /api/chat/upload takes the website session or the lab app's token
// (issue 812). Keycloak, the key store and the stored attachment are
// stubbed: the test follows who gets through and what reaches the action.
const APP_TOKEN = "app.header.signature"
let received: { actor: Actor; body: string }[] = []

mock.module("@/lib/auth/session", () => ({ getSession: async () => null }))
const keycloakToken = await import("@/lib/auth/keycloak-token")
mock.module("@/lib/auth/keycloak-token", () => ({
  ...keycloakToken,
  jwtAudiences: () => [keycloakToken.appAudience],
  verifyAppToken: async (token: string) => {
    if (token !== APP_TOKEN)
      throw new keycloakToken.TokenRefused(401, "invalid token")
    return { userId: "member-1", expiresAt: 0, session: "sid-1" }
  },
}))
const member = await import("@/lib/auth/member")
mock.module("@/lib/auth/member", () => ({
  ...member,
  isLabMember: async () => true,
}))
const apiKeys = await import("@/lib/actions/api-keys")
mock.module("@/lib/actions/api-keys", () => ({
  ...apiKeys,
  checkApiKey: async () => ({
    ok: true,
    userId: "member-1",
    keyId: "key-1",
    apps: ["chat"],
  }),
}))
const attachments = await import("@/lib/actions/chat-attachments")
mock.module("@/lib/actions/chat-attachments", () => ({
  ...attachments,
  receiveChatUpload: {
    ...attachments.receiveChatUpload,
    run: async (actor: Actor, input: { file: string }) => {
      received.push({ actor, body: await readFile(input.file, "utf8") })
      return { attachment_id: "att-1" }
    },
  },
}))

const { PUT } = await import("@/app/api/chat/upload/route")

const put = (authorization: string | null, body: BodyInit = "hello") =>
  PUT(
    new Request(
      "http://localhost/api/chat/upload?channel=00000000-0000-4000-8000-000000000001&name=a.txt",
      {
        method: "PUT",
        body,
        headers: authorization ? { authorization } : {},
      }
    )
  )

beforeEach(() => {
  received = []
})

test("the lab app's token uploads as the member, via app", async () => {
  const response = await put(`Bearer ${APP_TOKEN}`)
  expect(response.status).toBe(200)
  expect(await response.json()).toEqual({ attachment_id: "att-1" })
  expect(received).toEqual([
    {
      actor: { userId: "member-1", via: "app", session: "sid-1" },
      body: "hello",
    },
  ])
})

test("an API key and an agent key are refused", async () => {
  for (const key of ["wpk_somekey", "wag_somekey"]) {
    const response = await put(`Bearer ${key}`)
    expect(response.status).toBe(403)
  }
  expect(received).toEqual([])
})

test("no token is 401", async () => {
  const response = await put(null)
  expect(response.status).toBe(401)
  expect(await response.json()).toEqual({ error: "請先登入" })
  expect(received).toEqual([])
})

test("the app token keeps the size limit", async () => {
  const response = await put(
    `Bearer ${APP_TOKEN}`,
    new Uint8Array(MAX_ATTACHMENT_BYTES + 1)
  )
  expect(response.status).toBe(400)
  expect(received).toEqual([])
})
