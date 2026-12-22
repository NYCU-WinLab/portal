import { describe, expect, test } from "bun:test"

import { closeTimeOf, openLabel, taipeiParts } from "@/lib/bento"

const now = new Date("2026-12-22T17:30:00Z") // 12/23 01:30 in Taipei

describe("closeTimeOf", () => {
  test("nothing filled in is no closing time", () => {
    expect(closeTimeOf("", "", now)).toBeNull()
  })
  test("a day and a time are Taipei's", () => {
    expect(closeTimeOf("2026-12-27", "18:00", now)).toBe(
      "2026-12-27T18:00:00+08:00"
    )
  })
  test("a time alone is today's in Taipei, a day alone lasts until it ends", () => {
    expect(closeTimeOf("", "18:00", now)).toBe("2026-12-23T18:00:00+08:00")
    expect(closeTimeOf("2026-12-27", "", now)).toBe("2026-12-27T23:59:00+08:00")
  })
  test("what a form shows posts back the same time", () => {
    const at = "2026-12-26T16:05:00.000Z"
    const { date, time } = taipeiParts(at)
    expect(new Date(closeTimeOf(date, time)!).toISOString()).toBe(at)
  })
})

describe("openLabel", () => {
  test("says until when, and stops once that has passed", () => {
    const at = new Date("2026-12-27T10:00:00Z")
    expect(openLabel(null, now)).toBe("開放點餐")
    expect(openLabel(at, now)).toBe("開放點餐到 12/27 18:00")
    expect(openLabel(at, at)).toBe("開放點餐")
  })
})
