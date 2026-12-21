import { expect, test } from "bun:test"
import { Glob } from "bun"

import { NextRequest } from "next/server"

import { config, proxy } from "../proxy"

const matches = (path: string) =>
  config.matcher.some((m) => new RegExp(`^${m}$`).test(path))

// Behind the proxy, Next cuts a body at 10 MB and the route still runs, so a
// bigger file is stored broken (issue 656).
test("no upload route is behind the proxy", () => {
  const routes = [...new Glob("app/api/**/upload/route.ts").scanSync(".")].map(
    (file) => file.slice("app".length, -"/route.ts".length)
  )
  expect(routes.length).toBeGreaterThanOrEqual(3)
  expect(routes.filter(matches)).toEqual([])
})

test("pages and other API routes stay behind it", () => {
  for (const path of ["/music", "/chat", "/api/music/audio", "/api/events"])
    expect(matches(path)).toBe(true)
})

// The lab's app draws photo and bento cards with its own token (issue 783).
test("card pictures pass with a bearer token, nothing else does", () => {
  const photo = "/gallery/media/0b8c2f1e-4a6d-4c3b-9e2f-1a2b3c4d5e6f/thumb"
  const run = (path: string, headers: Record<string, string>) =>
    proxy(new NextRequest(`https://portal.winlab.tw${path}`, { headers }))
  const passes = (response: Response) => !response.headers.get("location")
  const bearer = { authorization: "Bearer x" }
  const chatFile = "/chat/files/0b8c2f1e-4a6d-4c3b-9e2f-1a2b3c4d5e6f"
  for (const path of [
    photo,
    "/bento/restaurants/abc/menu-image",
    `${chatFile}/thumb`,
    `${chatFile}/large`,
    `${chatFile}/full`,
  ]) {
    expect(passes(run(path, bearer))).toBe(true)
    expect(passes(run(path, {}))).toBe(false)
  }
  for (const path of [
    "/gallery",
    "/gallery/media/0b8c2f1e-4a6d-4c3b-9e2f-1a2b3c4d5e6f/thumb/x",
    "/gallery/media/0b8c2f1e-4a6d-4c3b-9e2f-1a2b3c4d5e6f/other",
    "/bento/restaurants/abc",
    "/chat",
    `${chatFile}/other`,
    `${chatFile}/full/x`,
  ])
    expect(passes(run(path, bearer))).toBe(false)
})
