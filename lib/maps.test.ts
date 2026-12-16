import { afterEach, expect, mock, test } from "bun:test"

import { findPlace } from "./maps"

const real = globalThis.fetch
afterEach(() => {
  globalThis.fetch = real
})

/** Answers each address once from the list; anything else fails the test. */
function answers(pages: Record<string, Response>) {
  const asked: string[] = []
  globalThis.fetch = mock(async (url: string | URL | Request) => {
    asked.push(String(url))
    const page = pages[String(url)]
    if (!page) throw new Error(`unexpected request to ${url}`)
    return page
  }) as unknown as typeof fetch
  return asked
}
const to = (location: string) =>
  new Response(null, { status: 302, headers: { location } })

const google = "https://maps.app.goo.gl/abc"
const apple = "https://maps.apple/p/abc"

test("a Google short link: reads where it points, without opening it", async () => {
  const asked = answers({
    [google]: to(
      "https://www.google.com/maps/place/Cafe/@1,2,17z/data=!8m2!3d24.8!4d120.9"
    ),
  })
  expect(await findPlace(google)).toEqual({ query: "24.8,120.9", name: "Cafe" })
  expect(asked).toEqual([google])
})

test("an Apple short link: the place comes from its page", async () => {
  const page = "https://maps.apple.com/place?place-id=I1&_provider=9902"
  answers({
    [apple]: to(page),
    [page]: new Response(
      `<meta property="place:location:latitude" content="48.9945656">
       <meta property="place:location:longitude" content="8.3987904">
       <meta property="og:title" content="Tom &amp; Jerry&#39;s">`
    ),
  })
  expect(await findPlace(apple)).toEqual({
    query: "48.9945656,8.3987904",
    name: "Tom & Jerry's",
  })
})

test("never follows a link off the map sites", async () => {
  for (const away of [
    "http://169.254.169.254/latest/meta-data",
    "http://localhost:3000/",
    "https://evil.tw/maps/place/X",
  ]) {
    const asked = answers({ [google]: to(away) })
    expect(await findPlace(google)).toBeNull()
    expect(asked).toEqual([google])
  }
})

test("asks nothing about an address that is not a map link", async () => {
  const asked = answers({})
  expect(await findPlace("http://localhost:3000/")).toBeNull()
  expect(asked).toEqual([])
})

test("a link that points at itself ends", async () => {
  const asked = answers({ [google]: to(google) })
  expect(await findPlace(google)).toBeNull()
  expect(asked.length).toBeLessThanOrEqual(4)
})

test("a link that is gone has no place; a broken service is an error", async () => {
  answers({ [google]: new Response("", { status: 404 }) })
  expect(await findPlace(google)).toBeNull()
  answers({ [google]: new Response("", { status: 503 }) })
  expect(findPlace(google)).rejects.toThrow("503")
})
