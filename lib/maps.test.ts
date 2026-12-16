import { afterEach, expect, mock, spyOn, test } from "bun:test"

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
  expect(await findPlace(google)).toEqual({
    query: "24.8,120.9",
    name: "Cafe",
    cid: null,
  })
  expect(asked).toEqual([google])
})

const page = "https://maps.apple.com/place?place-id=I1&_provider=9902"
const applePage = () =>
  new Response(
    `<meta property="place:location:latitude" content="48.9945656">
     <meta property="place:location:longitude" content="8.3987904">
     <meta property="og:title" content="Tom &amp; Jerry&#39;s">`
  )
const pin = { query: "48.9945656,8.3987904", name: "Tom & Jerry's" }
const search =
  "https://maps.google.com/maps?q=Tom+%26+Jerry%27s&ll=48.9945656%2C8.3987904&z=17&hl=zh-TW&output=embed"
const byId = (cid: string) =>
  `https://maps.google.com/maps?cid=${cid}&hl=zh-TW&output=embed`
/** Google's embed page: the businesses it found, as it writes them. */
const hits = (...list: [cid: string, lat: number, lng: number][]) =>
  new Response(
    list
      .map(([cid, lat, lng]) => `[["51","${cid}"],"/g/1",null,[${lat},${lng}]`)
      .join()
  )
const titled = (name: string, address = "Bahnhofpl. 12") =>
  new Response(
    `["0x1:0x2",${JSON.stringify(address + name)},[48.9,8.3],"5"],${JSON.stringify(name)},["x"]`
  )

test("an Apple short link: the nearest business on Google by the same name", async () => {
  answers({
    [apple]: to(page),
    [page]: applePage(),
    [search]: hits(["7", 489961500, 83933800], ["5", 489945567, 83988692]),
    [byId("5")]: titled("TOM & JERRY’S Karlsruhe"),
  })
  expect(await findPlace(apple)).toEqual({ ...pin, cid: "5" })
})

test("an Apple link that says where it is: only Google is asked", async () => {
  const asked = answers({
    [search]: hits(["5", 489945567, 83988692]),
    [byId("5")]: titled("Tom & Jerry's"),
  })
  expect(
    await findPlace(
      "https://maps.apple.com/?q=Tom+%26+Jerry%27s&ll=48.9945656,8.3987904"
    )
  ).toEqual({ ...pin, cid: "5" })
  expect(asked).toEqual([search, byId("5")])
})

test("of neighbors that carry the name, the one closest to it", async () => {
  answers({
    [apple]: to(page),
    [page]: applePage(),
    [search]: hits(["5", 489945656, 83987904], ["6", 489945800, 83987904]),
    [byId("5")]: titled("Tom & Jerry's Corner Snacks"),
    [byId("6")]: titled("The Tom & Jerry's"),
  })
  expect(await findPlace(apple)).toEqual({ ...pin, cid: "6" })
})

test("never another business's card: the pin stays", async () => {
  const pages = () => ({ [apple]: to(page), [page]: applePage() })
  // Another shop at the same spot.
  answers({
    ...pages(),
    [search]: hits(["5", 489945567, 83988692]),
    [byId("5")]: titled("Cat Cafe", "Tom & Jerry's Street 1"),
  })
  expect(await findPlace(apple)).toEqual({ ...pin, cid: null })
  // The chain's next branch, 130 m away.
  answers({ ...pages(), [search]: hits(["7", 489957400, 83987904]) })
  expect(await findPlace(apple)).toEqual({ ...pin, cid: null })
  // Nothing found, or Google's page reads differently one day.
  answers({ ...pages(), [search]: new Response("<html>") })
  expect(await findPlace(apple)).toEqual({ ...pin, cid: null })
})

test("the pin stays when Google does not answer", async () => {
  const error = spyOn(console, "error").mockImplementation(() => {})
  answers({
    [apple]: to(page),
    [page]: applePage(),
    [search]: new Response("", { status: 503 }),
  })
  expect(await findPlace(apple)).toEqual({ ...pin, cid: null })
  expect(error).toHaveBeenCalledTimes(1)
  error.mockRestore()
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
