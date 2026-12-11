import { expect, test } from "bun:test"

import {
  linkedPaths,
  MAX_TARGETS,
  parseLinks,
  renderLinks,
  urlTarget,
  wikiPath,
} from "@/lib/wiki/links"

const story = [
  "[[people/redycc|Redycc]] 要視訊幫 [[people/cindy]] 慶生。",
  "",
  "> [[people/cindy|Cindy]]：Redycc 原本不是這樣的 23:11",
  "",
  "![蛋糕](/wiki/files/cake.jpg) 見 [[lore/four-skills]] 與 [B09](/wiki/places/b09)",
  "修好的 PR：https://github.com/NYCU-WinLab/portal/pull/10，順便看 https://gitlab.winlab.tw/lab/tools/door/-/merge_requests/7",
].join("\n")

test("reads every kind of link once, in the order written", () => {
  expect(parseLinks(story)).toEqual([
    "wiki:people/redycc",
    "wiki:people/cindy",
    "wiki:lore/four-skills",
    "file:cake.jpg",
    "wiki:places/b09",
    "github:nycu-winlab/portal#10",
    "gitlab:lab/tools/door!7",
  ])
  expect(linkedPaths(story)).toEqual([
    "people/redycc",
    "people/cindy",
    "lore/four-skills",
    "places/b09",
  ])
})

test("links shown as code are not links", () => {
  expect(parseLinks("`[[people/cindy]]`\n```\n[[people/redycc]]\n```")).toEqual(
    []
  )
})

test("normalizes GitHub, GitLab and album URLs to one target each", () => {
  const gh = "https://github.com/NYCU-WinLab/portal"
  expect(urlTarget(`${gh}/issues/12`)).toBe("github:nycu-winlab/portal#12")
  expect(urlTarget(`${gh}/commit/C1EC61CD126EE37B`)).toBe(
    "github:nycu-winlab/portal@c1ec61c"
  )
  expect(urlTarget(`${gh}/pull/10/commits/c1ec61cd126ee37b`)).toBe(
    "github:nycu-winlab/portal@c1ec61c"
  )
  expect(urlTarget(`${gh}/pull/10/files`)).toBe("github:nycu-winlab/portal#10")
  expect(urlTarget(`${gh}/tree/main`)).toBeNull()
  const gl = "https://gitlab.winlab.tw/lab/door"
  expect(urlTarget(`${gl}/-/issues/3`)).toBe("gitlab:lab/door#3")
  expect(urlTarget(`${gl}/-/commit/abcdef1234`)).toBe("gitlab:lab/door@abcdef1")
  expect(urlTarget("https://gallery.winlab.tw/albums/xmas-2026")).toBe(
    "gallery:/albums/xmas-2026"
  )
  expect(urlTarget("https://example.com/pull/1")).toBeNull()
  expect(urlTarget("not a url")).toBeNull()
})

test("accepts wiki paths only in the wiki's own shape", () => {
  expect(wikiPath("/wiki/people/cindy/")).toBe("people/cindy")
  expect(wikiPath("people/../x")).toBeNull()
  expect(wikiPath("%E0%A4%A")).toBeNull()
})

test("caps the targets of one page", () => {
  const many = Array.from({ length: MAX_TARGETS + 5 }, (_, i) => `[[p/x${i}]]`)
  expect(parseLinks(many.join(" "))).toHaveLength(MAX_TARGETS)
})

test("renders links with titles, missing pages and hidden people", () => {
  const titles = new Map([
    ["people/redycc", "Redycc"],
    ["people/cindy", "Cindy"],
  ])
  const out = renderLinks(
    "[[people/redycc]] 和 [[people/cindy|壽星]]、[[people/nobody]]，`[[people/cindy]]`，[她](/wiki/people/cindy)",
    titles,
    new Set(["people/cindy"])
  )
  expect(out).toBe(
    "[Redycc](/wiki/people/redycc) 和 壽星、[nobody](/wiki/new?path=people%2Fnobody)，`[[people/cindy]]`，她"
  )
  expect(renderLinks("[[x|a]b]]", new Map())).toBe("[[x|a]b]]")
  expect(renderLinks("[[x|a\\]]]", new Map([["x", "X"]]))).toContain(
    "](/wiki/x)"
  )
})
