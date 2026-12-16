import { describe, expect, test } from "bun:test"

import { meetingTime, meetingWhen } from "./cards"
import { hrefOf, idAt, linksIn, refOf, refsLabel, uniqueRefs } from "./refs"

const at = (path: string, address: string) =>
  idAt(path, new URL(address, "https://portal.test"))

describe("addresses", () => {
  test("an id in the path", () => {
    expect(at("/trip/:id", "/trip/abc")).toBe("abc")
    expect(at("/trip/:id", "/trip/abc/")).toBe("abc")
    // It says more than which trip, so it stays a link.
    expect(at("/trip/:id", "/trip/abc?x=1")).toBeNull()
    expect(at("/trip/:id", "/trip/abc#y")).toBeNull()
    expect(at("/trip/:id", "/trip")).toBeNull()
    expect(at("/trip/:id", "/trip/abc/files")).toBeNull()
    expect(at("/trip/:id", "/trips/abc")).toBeNull()
  })
  test("an id that holds slashes, there and back", () => {
    const path = "/wiki/:id+"
    expect(at(path, "/wiki/infra/%E9%9B%B2")).toBe("infra/雲")
    expect(hrefOf(path, "infra/雲")).toBe("/wiki/infra/%E9%9B%B2")
    expect(at(path, "/wiki/%zz")).toBeNull()
  })
  test("an id in the query", () => {
    expect(at("/meetings?m=:id", "/meetings?m=abc")).toBe("abc")
    expect(at("/meetings?m=:id", "/meetings")).toBeNull()
    expect(hrefOf("/meetings?m=:id", "a b")).toBe("/meetings?m=a%20b")
  })
  test("the one thing at an address", () => {
    expect(at("/music", "/music")).toBe("now")
    expect(at("/music", "/music/playlists/abc")).toBeNull()
    expect(hrefOf("/music", "now")).toBe("/music")
  })
})

test("a link ends at Chinese punctuation", () => {
  const text =
    "看https://a.test/x，還有（https://a.test/y）和 https://a.test/z."
  expect(linksIn(text, (url) => url.pathname).map((l) => l.found)).toEqual([
    "/x",
    "/y",
    "/z",
  ])
})

test("references", () => {
  expect(refOf("wiki:infra/a:b")).toEqual({ kind: "wiki", id: "infra/a:b" })
  expect(refOf("door:1")).toBeNull()
  expect(refOf(undefined)).toBeNull()
  const photo = { kind: "photo" as const, id: "1" }
  expect(uniqueRefs([photo, photo])).toEqual([photo])
  expect(refsLabel([photo, { kind: "bento" }, photo])).toBe("[照片、便當單]")
  expect(refsLabel([])).toBe("")
  // A kind a newer version sent.
  expect(refsLabel([{ kind: "toString" }])).toBe("[卡片]")
})

describe("a meeting's badge", () => {
  const meeting = {
    starts: "2026-12-22T06:00:00.000Z",
    ends: "2026-12-22T07:00:00.000Z",
    cancelled: false,
  }
  const when = (time: string, more = {}) =>
    meetingWhen({ ...meeting, ...more }, Date.parse(time)).text
  test("counts down, runs and ends", () => {
    expect(when("2026-12-20T06:00:00Z")).toBe("2 天後")
    expect(when("2026-12-22T03:00:00Z")).toBe("3 小時後")
    expect(when("2026-12-22T05:30:00Z")).toBe("30 分鐘後")
    expect(when("2026-12-22T06:00:00Z")).toBe("進行中")
    expect(when("2026-12-22T07:00:00Z")).toBe("已結束")
    expect(when("2026-12-22T05:30:00Z", { cancelled: true })).toBe("已取消")
  })
  test("names the day, with the date when it is far", () => {
    const now = Date.parse("2026-12-20T06:00:00Z")
    expect(meetingTime("2026-12-22", "14:00", now)).toBe("週二 14:00")
    expect(meetingTime("2026-12-29", "14:00", now)).toBe("12/29 週二 14:00")
  })
})
