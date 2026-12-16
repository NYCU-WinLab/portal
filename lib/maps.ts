// Where a Google or Apple Maps link points. Public, no credentials. Only the
// chat map action calls it.

import { mapLink, type MapPlace } from "@/lib/chat/map-links"

const TIMEOUT_MS = 5000
/** A short link, its page, and the page's newer address. */
const MAX_HOPS = 4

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

/** The place behind a map link, or null when it has none. Members write the
 * links, so every hop must itself be a map link (mapLink) before it is
 * asked: a redirect never leads the portal to another host. */
export async function findPlace(address: string): Promise<MapPlace | null> {
  let next = address
  for (let hop = 0; hop < MAX_HOPS; hop++) {
    const link = mapLink(next)
    if (!link?.lookup) return link?.place ?? null
    // No browser User-Agent: Google answers one with a page of scripts
    // instead of the redirect.
    const response = await fetch(link.href, {
      redirect: "manual",
      cache: "no-store",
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
    const lat = meta(html, "place:location:latitude")
    const lng = meta(html, "place:location:longitude")
    if (!lat || !lng) return null
    return {
      query: `${lat},${lng}`,
      name: meta(html, "og:title") || null,
    }
  }
  return null
}
