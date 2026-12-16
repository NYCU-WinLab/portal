// Google and Apple Maps links in a chat message, and the place each one is
// about. Pure, for both sides: the page reads a full link by itself; a short
// link says nothing until the portal asks where it points (lib/maps.ts).

export type MapPlace = {
  /** What the map is asked for: "24.787,120.997", or a name or address. */
  query: string
  name: string | null
  /** Google's id of the place: with it the map shows the business's card
   * (name, address, rating). */
  cid: string | null
}

export type MapLink = {
  href: string
  provider: "google" | "apple"
  /** Null when the link alone does not say, or has no one place (a route). */
  place: MapPlace | null
  /** The portal can say more (findPlace): the place behind a short link, or
   * Google's id of one on Apple Maps. */
  lookup: boolean
}

/** Maps under one message; a longer list of links stays text. */
const MAX_MAPS = 3

const GOOGLE = /^(?:www\.|maps\.)?google\.(?:com|[a-z]{2}|com?\.[a-z]{2})$/
const NUMBER = String.raw`-?\d{1,3}(?:\.\d+)?`
const PAIR = new RegExp(`^\\s*(${NUMBER})\\s*,\\s*(${NUMBER})\\s*$`)
/** The middle of the view: /@24.787,120.997,17z */
const VIEW = new RegExp(`/@(${NUMBER}),(${NUMBER})`)
/** A pin in Google's data: !3d24.787!4d120.997 */
const PIN = new RegExp(`!3d(${NUMBER})!4d(${NUMBER})`, "g")
/** A place in Google's data, !1s0x60188b49101975bd:0xa4d389d765fd2d94: the
 * second half is its cid. */
const ID = /!1s0x[0-9a-f]+:(0x[0-9a-f]+)/g

const point = (lat?: string, lng?: string) =>
  lat && lng && Math.abs(Number(lat)) <= 90 && Math.abs(Number(lng)) <= 180
    ? `${lat},${lng}`
    : null

/** "24.787, 120.997" as a point, or null for any other text. */
export const pair = (text: string | null): string | null => {
  const found = PAIR.exec(text ?? "")
  return point(found?.[1], found?.[2])
}

/** A path segment as text, or null when its escapes are broken. */
function words(segment: string | undefined) {
  try {
    return decodeURIComponent((segment ?? "").replace(/\+/g, " ")).trim()
  } catch {
    return null
  }
}

// A point is one exact pin; a name is a search, which may land on another
// branch of the same shop or on none. So the name only says what it is, and
// is searched for when the link has no point.
const placeOf = (
  at: string | null,
  text: string | null,
  cid: string | null = null
): MapPlace | null => {
  const name = text && !pair(text) ? text : null
  const query = at ?? pair(text) ?? name
  return query ? { query, name, cid } : null
}

function googlePlace(url: URL): MapPlace | null {
  const { pathname, searchParams } = url
  if (/^\/maps\/(?:dir|d)\//.test(pathname)) return null
  const asked = searchParams.get("q") ?? searchParams.get("query")
  if (asked?.startsWith("place_id:")) return null
  const [, segment] = /^\/maps\/(?:place|search)\/([^/@]+)/.exec(pathname) ?? []
  const pin = [...pathname.matchAll(PIN)].at(-1)
  const view = VIEW.exec(pathname)
  const text = asked ?? words(segment)
  // A link from a search or a list names other places first.
  const id =
    [...pathname.matchAll(ID)].at(-1)?.[1] ??
    /^0x[0-9a-f]+:(0x[0-9a-f]+)$/.exec(searchParams.get("ftid") ?? "")?.[1]
  // The view is only roughly where the place is, so it comes after a point
  // written as the name.
  return placeOf(
    point(pin?.[1], pin?.[2]) ?? pair(text) ?? point(view?.[1], view?.[2]),
    text,
    id ? BigInt(id).toString() : null
  )
}

function applePlace({ searchParams: q }: URL): MapPlace | null {
  return placeOf(
    pair(q.get("coordinate")) ?? pair(q.get("ll")),
    q.get("name") ?? q.get("q") ?? q.get("address")
  )
}

/** The map link an address is, or null. Only these addresses are ever asked
 * by the portal (findPlace), so this is also its list of allowed hosts. */
export function mapLink(address: string): MapLink | null {
  const url = URL.canParse(address) ? new URL(address) : null
  if (!url || !/^https?:$/.test(url.protocol)) return null
  if (url.port || url.username || url.password) return null
  url.protocol = "https:"
  const { hostname, pathname, searchParams, href } = url
  const short =
    (hostname === "maps.app.goo.gl" && /^\/[\w-]+/.exec(pathname)) ||
    (hostname === "goo.gl" && /^\/maps\/[\w-]+/.exec(pathname)) ||
    (hostname === "maps.apple" && /^\/p\/[\w.~-]+/.exec(pathname))
  if (short)
    return {
      // The code only: text typed right after it is not part of the link.
      href: url.origin + short[0],
      provider: hostname === "maps.apple" ? "apple" : "google",
      place: null,
      lookup: true,
    }
  if (
    GOOGLE.test(hostname) &&
    (hostname.startsWith("maps.") || /^\/maps(?:\/|$)/.test(pathname))
  )
    return { href, provider: "google", place: googlePlace(url), lookup: false }
  if (hostname === "maps.apple.com" && url.search) {
    const place = applePlace(url)
    const id = searchParams.has("place-id") || searchParams.has("auid")
    const lookup = place ? !!(place.name && pair(place.query)) : id
    return { href, provider: "apple", place, lookup }
  }
  return null
}

/** The map links in a message, each once, the first few. Chinese puts no
 * space after a link, so one ends at full-width punctuation. */
export function mapLinks(text: string): MapLink[] {
  const addresses = text.match(
    /https?:\/\/[^\s<>"，。、；：！？（）「」『』【】《》〈〉…]+/gi
  )
  const links = (addresses ?? []).flatMap(
    (address) => mapLink(address.replace(/[.,;:!?)\]]+$/, "")) ?? []
  )
  return [...new Map(links.map((l) => [l.href, l])).values()].slice(0, MAX_MAPS)
}

/** Google's map of a place in a frame, which needs no key. Apple has none
 * without one, so an Apple link is drawn here too. */
export function embedUrl({ query, cid }: MapPlace): string {
  const params = new URLSearchParams({
    ...(cid ? { cid } : { q: query }),
    hl: "zh-TW",
    output: "embed",
    // Google fits a place it knows, which may be a street or a city.
    ...(!cid && pair(query) && { z: "16" }),
  })
  return `https://maps.google.com/maps?${params}`
}
