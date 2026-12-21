import { beforeEach, expect, mock, test } from "bun:test"

import { RateLimited, Refusal } from "@/lib/refusal"

// The share link download route: a used up link limit is 429 with
// Retry-After, any other refusal (the file service failing) stays 503.
let failure: Error | null = null
mock.module("@/lib/files", () => ({ filesConfigured: () => true }))
mock.module("@/lib/auth/session", () => ({ getSession: async () => null }))
mock.module("@/lib/actions/files-share", () => ({
  openLink: async () => ({
    download: async () => {
      if (failure) throw failure
      return { url: "https://files.example/object" }
    },
  }),
}))

const { GET } = await import("@/app/cloud/link/[token]/download/route")

const get = () =>
  GET(new Request("http://localhost/cloud/link/abc/download"), {
    params: Promise.resolve({ token: "abc" }),
  })

beforeEach(() => {
  failure = null
})

test("a download redirects to the file service", async () => {
  const response = await get()
  expect(response.status).toBe(302)
  expect(response.headers.get("location")).toBe("https://files.example/object")
})

test("a used up link limit answers 429 with Retry-After", async () => {
  failure = new RateLimited("這個連結最近被下載太多次，請稍後再試", 3600)
  const response = await get()
  expect(response.status).toBe(429)
  expect(response.headers.get("retry-after")).toBe("3600")
  expect(await response.text()).toContain("下載太多次")
})

test("a file service refusal stays 503 without Retry-After", async () => {
  failure = new Refusal("檔案服務暫時無法使用")
  const response = await get()
  expect(response.status).toBe(503)
  expect(response.headers.get("retry-after")).toBeNull()
})

test("a bug is not turned into a response", async () => {
  failure = new Error("boom")
  await expect(get()).rejects.toThrow("boom")
})
