import { expect, test } from "bun:test"
import { Glob } from "bun"

import { config } from "../proxy"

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
