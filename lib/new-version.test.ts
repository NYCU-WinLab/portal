import { describe, expect, test } from "bun:test"

import { firstTry } from "./new-version"

const store = (broken = false) => {
  const kept = new Map<string, string>()
  return {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (broken) throw new Error("storage is off")
      kept.set(key, value)
    },
  }
}

describe("one automatic reload per build", () => {
  test("a build gets one try, the next build its own", () => {
    const s = store()
    expect(firstTry(s, "sha-b")).toBe(true)
    expect(firstTry(s, "sha-b")).toBe(false)
    expect(firstTry(s, "sha-c")).toBe(true)
    // Two builds taking turns behind the gateway do not loop either.
    expect(firstTry(s, "sha-b")).toBe(false)
  })

  test("without storage the reload is the member's", () => {
    expect(firstTry(store(true), "sha-b")).toBe(false)
  })
})
