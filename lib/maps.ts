// Where a Google or Apple Maps link points. Public, no credentials. Only the
// chat map action calls it.

import { embedUrl, mapLink, type MapPlace, pair } from "@/lib/chat/map-links"

const TIMEOUT_MS = 5000
/** A short link, its page, and the page's newer address. */
const MAX_HOPS = 4
/** How far apart Apple and Google may put the same business. Usually a few
 * meters; a chain may have its next branch 150 away. */
const SAME_PLACE_M = 80
/** Businesses near the point whose names are read. */
const MAX_NEIGHBORS = 8

/** A meta tag of Apple's place page, its few escapes undone. */
function meta(html: string, property: string) {
  const [, value] =
    new RegExp(`<meta property="${property}" content="([^"]*)"`).exec(html) ??
    []
  return value
    ?.replace(/&#39;|&#x27;/gi, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
}

/** The place a link or the page behind it says. Members write the links, so
 * every hop must itself be a map link (mapLink) before it is asked: a
 * redirect never leads the portal to another host. */
async function behind(address: string): Promise<MapPlace | null> {
  let next = address
  for (let hop = 0; hop < MAX_HOPS; hop++) {
    const link = mapLink(next)
    if (!link || link.place || !link.lookup) return link?.place ?? null
    // No browser User-Agent: Google answers one with a page of scripts
    // instead of the redirect.
    const response = await fetch(link.href, {
      redirect: "manual",
      cache: "no-store",
      // Apple writes names in the language asked for, as embedUrl asks Google.
      headers: { "accept-language": "zh-TW" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    const location = response.headers.get("location")
    if (location) {
      next = new URL(location, link.href).href
      continue
    }
    if (response.status === 429 || response.status >= 500)
      throw new Error(`${link.provider} maps ${response.status}`)
    if (!response.ok || link.provider !== "apple") return null
    const html = await response.text()
    const query = pair(
      `${meta(html, "place:location:latitude")},${meta(html, "place:location:longitude")}`
    )
    if (!query) return null
    return { query, name: meta(html, "og:title") || null, cid: null }
  }
  return null
}

async function embedPage(url: string) {
  const response = await fetch(url, {
    cache: "no-store",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  if (!response.ok) throw new Error(`google maps embed ${response.status}`)
  return response.text()
}

/** Meters between two points, flat: good enough inside a city. */
function meters(a: number[], b: number[]) {
  const degree = 111_320
  const east = (a[1] - b[1]) * Math.cos((a[0] * Math.PI) / 180)
  return Math.hypot(a[0] - b[0], east) * degree
}

/** Letters and digits only, so "TOM & JERRY’S" is "Tom & Jerry's". */
const plain = (text: string) =>
  text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "")

/** A business Google's embed page found: its cid and where it is, in 1e-7
 * degrees. */
const HIT = /\[\["\d+","(\d+)"\],(?:"[^"]*"|null),null,\[(-?\d+),(-?\d+)\]/g
/** The page of one place: its id, address and point, then its name. */
const NAME =
  /\["0x[0-9a-f]+:0x[0-9a-f]+","(?:[^"\\]|\\.)*",\[[^\]]*\](?:,"\d+")?\],("(?:[^"\\]|\\.)*")/

/** Google's id of a business known by name and point. A search near a point
 * also finds its neighbors, and a wrong card is worse than none: it must be
 * close by and carry the name. Of several (a temple, and the snack bar named
 * after it) the one that adds least to the name is it. The page is Google's
 * own and may change; then nothing matches. */
async function googleId({ query, name }: MapPlace): Promise<string | null> {
  if (!name || !plain(name)) return null
  const at = query.split(",").map(Number)
  const search = new URLSearchParams({
    q: name,
    ll: query,
    z: "17",
    hl: "zh-TW",
    output: "embed",
  })
  const found = await embedPage(`https://maps.google.com/maps?${search}`)
  const near = [...found.matchAll(HIT)]
    .map(([, cid, lat, lng]) => ({
      cid,
      away: meters(at, [Number(lat) / 1e7, Number(lng) / 1e7]),
    }))
    .filter((hit) => hit.away <= SAME_PLACE_M)
    .sort((a, b) => a.away - b.away)
    .slice(0, MAX_NEIGHBORS)
  const named = await Promise.all(
    near.map(async ({ cid }) => {
      const page = await embedPage(embedUrl({ query, name, cid }))
      const found = NAME.exec(page)
      return { cid, name: found ? plain(JSON.parse(found[1])) : "" }
    })
  )
  const [same] = named
    .filter((hit) => hit.name.includes(plain(name)))
    .sort((a, b) => a.name.length - b.name.length)
  return same?.cid ?? null
}

/** The place behind a map link, or null when it has none. One on Apple Maps
 * gets Google's id when Google surely has the same business. */
export async function findPlace(address: string): Promise<MapPlace | null> {
  const place = await behind(address)
  if (mapLink(address)?.provider !== "apple") return place
  if (!place?.name || !pair(place.query)) return place
  try {
    return { ...place, cid: await googleId(place) }
  } catch (error) {
    // The card is an extra: the place is known, so its pin stays.
    console.error("map card lookup failed", error)
    return place
  }
}
