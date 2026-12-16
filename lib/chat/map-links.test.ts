import { describe, expect, test } from "bun:test"

import { embedUrl, mapLink, mapLinks } from "./map-links"

const place = (url: string) => mapLink(url)?.place ?? null

describe("Google Maps links", () => {
  test("the pin wins over the middle of the view", () => {
    expect(
      place(
        "https://www.google.com/maps/place/The+British+Library/@51.5300013,-0.1288293,18z/data=!3m2!4b1!4m6!3m5!1s0x48761b3b70171395:0x18905479de0fdb25!8m2!3d51.5299717!4d-0.1276759!16zL20?entry=tts"
      )
    ).toEqual({
      query: "51.5299717,-0.1276759",
      name: "The British Library",
      cid: "1770007535949962021",
    })
  })

  test("with several pins, the last one is the place", () => {
    expect(
      place(
        "https://www.google.com/maps/place/B20/@37.48,-122.15,17z/data=!4m13!8m2!3d37.4846226!4d-122.1478646!3m4!1s0x0:0x1!8m2!3d37.4810288!4d-122.154329"
      )?.query
    ).toBe("37.4810288,-122.154329")
  })

  test("without a pin, the name is looked up", () => {
    expect(
      place(
        "https://www.google.com.tw/maps/place/%E6%96%B0%E7%AB%B9%E8%BB%8A%E7%AB%99/data=!4m2!3m1!1s0x1:0x2"
      )
    ).toEqual({ query: "新竹車站", name: "新竹車站", cid: "2" })
  })

  test.each([
    ["https://maps.google.com/?q=24.787,120.997", "24.787,120.997", null],
    ["https://maps.google.com/maps?q=24.787,+120.997", "24.787,120.997", null],
    ["https://www.google.com/maps/search/?api=1&query=EC411", "EC411", "EC411"],
    [
      "https://www.google.com/maps/search/coffee+shop/",
      "coffee shop",
      "coffee shop",
    ],
    ["https://www.google.com/maps/@24.787,120.997,15z", "24.787,120.997", null],
  ])("%s", (url, query, name) => {
    expect(place(url)).toEqual({ query, name, cid: null })
  })

  test("the business is the last id in the link, not one seen on the way", () => {
    expect(
      place(
        "https://www.google.com/maps/place/ONIBUS+COFFEE/@35.646407,139.6972208,1126m/data=!3m1!1e3!4m14!1m7!3m6!1s0x60188b4ecc010001:0xf4a3a9683ea17a82!2sTraveler's+Factory!8m2!3d35.6447453!4d139.6972329!16s%2Fg%2F1ptxbbhpc!3m5!1s0x60188b49101975bd:0xa4d389d765fd2d94!8m2!3d35.6431767!4d139.6980318!16s%2Fg%2F11cjk4g54r?hl=zh-TW"
      )
    ).toEqual({
      query: "35.6431767,139.6980318",
      name: "ONIBUS COFFEE",
      cid: "11876988200528194964",
    })
  })

  test("an id in the query counts too", () => {
    expect(place("http://maps.google.com/?q=Hsinchu&ftid=0x1:0x2")?.cid).toBe(
      "2"
    )
  })

  test("directions and shared lists have no one place, and nothing to look up", () => {
    for (const url of [
      "https://www.google.com/maps/dir/A/B/@24.7,120.9,15z",
      "https://www.google.com/maps/d/viewer?mid=abc",
      "https://www.google.com/maps/place/?q=place_id:ChIJabc",
    ])
      expect(mapLink(url)).toMatchObject({ place: null, lookup: false })
  })

  test("short links are looked up", () => {
    for (const url of [
      "https://maps.app.goo.gl/E3mZqSQADr4rvLnQA",
      "https://goo.gl/maps/6szBk5Tsaaq",
    ])
      expect(mapLink(url)).toEqual({
        href: url,
        provider: "google",
        place: null,
        lookup: true,
      })
  })
})

describe("Apple Maps links", () => {
  test.each([
    [
      "https://maps.apple.com/?q=Hsinchu+Station&ll=24.8016,120.9717",
      "24.8016,120.9717",
      "Hsinchu Station",
      true,
    ],
    [
      "https://maps.apple.com/place?coordinate=24.8016%2C120.9717&name=Station",
      "24.8016,120.9717",
      "Station",
      true,
    ],
    ["https://maps.apple.com/?ll=24.8,120.9", "24.8,120.9", null, false],
    [
      "https://maps.apple.com/?address=1001+University+Road",
      "1001 University Road",
      "1001 University Road",
      false,
    ],
  ])("%s, with Google's id to look up: %p", (url, query, name, lookup) => {
    expect(mapLink(url)).toMatchObject({
      provider: "apple",
      place: { query, name, cid: null },
      lookup,
    })
  })

  test("a short link or a bare place id is looked up", () => {
    for (const url of [
      "https://maps.apple/p/9rx5ZxiEd0hRd~",
      "https://maps.apple.com/place?place-id=I5F43FE7322B14BBA&_provider=9902",
      "https://maps.apple.com/place?auid=1171373762437621310&lsp=6489",
    ])
      expect(mapLink(url)).toMatchObject({ place: null, lookup: true })
  })
})

describe("what is not a map link", () => {
  test.each([
    "https://www.google.com/search?q=maps",
    "https://google.com.evil.tw/maps/place/X",
    "https://evil.tw/maps.app.goo.gl/abc",
    "https://maps.app.goo.gl.evil.tw/abc",
    "https://maps.app.goo.gl@evil.tw/abc",
    "https://maps.app.goo.gl:8443/abc",
    "https://user:pass@maps.app.goo.gl/abc",
    "https://goo.gl/abc",
    "https://maps.app.goo.gl/",
    "https://maps.apple.com/",
    "ftp://maps.app.goo.gl/abc",
    "not a url",
  ])("%s", (url) => {
    expect(mapLink(url)).toBeNull()
  })

  test("broken escapes and places off the earth", () => {
    expect(place("https://www.google.com/maps/place/%E6%9/data=x")).toBeNull()
    expect(place("https://www.google.com/maps/@124.7,120.9,15z")).toBeNull()
  })
})

describe("links in a message", () => {
  const short = "https://maps.app.goo.gl/E3mZqSQADr4rvLnQA"
  const found = (text: string) => mapLinks(text).map((l) => l.href)

  test("Chinese text and punctuation around a link stay out of it", () => {
    for (const text of [
      `約這裡${short}，七點`,
      `約這裡 ${short}。`,
      `（${short}）`,
      `(${short})`,
      `在 ${short}集合`,
      `go to ${short}.`,
    ])
      expect(found(text)).toEqual([short])
  })

  test("a Google link keeps the Chinese in its path", () => {
    expect(
      mapLinks("https://www.google.com/maps/place/新竹車站/@24.8,120.9,17z")[0]
        ?.place?.name
    ).toBe("新竹車站")
  })

  test("the same link once, and at most 3", () => {
    expect(found(`${short} ${short}`)).toEqual([short])
    const many = ["a", "b", "c", "d"].map((c) => `https://maps.app.goo.gl/${c}`)
    expect(found(many.join("\n"))).toEqual(many.slice(0, 3))
  })

  test("no link, no map", () => {
    expect(mapLinks("在 EC411 開會 https://portal.winlab.tw")).toEqual([])
  })
})

test("the map is always Google's, whatever the text says", () => {
  const url = new URL(
    embedUrl({ query: "x&output=html#https://evil.tw", name: null, cid: null })
  )
  expect(url.origin + url.pathname).toBe("https://maps.google.com/maps")
  expect(url.searchParams.get("q")).toBe("x&output=html#https://evil.tw")
  expect(url.searchParams.getAll("output")).toEqual(["embed"])
})

test("a business is asked for by its id, which shows its card", () => {
  const url = new URL(embedUrl({ query: "24.8,120.9", name: "A", cid: "123" }))
  expect(url.searchParams.get("cid")).toBe("123")
  expect(url.searchParams.has("q")).toBe(false)
})
