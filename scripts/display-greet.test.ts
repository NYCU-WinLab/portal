import { afterEach, expect, test } from "bun:test"

import { greet } from "@/lib/display"

const realFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = realFetch
})

async function sent(memberId?: string | null) {
  process.env.DISPLAY_API_URL = "https://display.test"
  process.env.DISPLAY_API_SECRET = "secret"
  let body: unknown
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    body = JSON.parse(String(init?.body))
    return new Response(null, { status: 200 })
  }) as typeof fetch
  await greet("Ada", memberId)
  return body
}

test("greet sends the member id when it has one", async () => {
  expect(await sent("u1")).toEqual({
    name: "Ada",
    member_id: "u1",
    seconds: 10,
  })
})

test("greet leaves member_id out when unknown", async () => {
  expect(await sent(null)).toEqual({ name: "Ada", seconds: 10 })
})
