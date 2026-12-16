// Folder listings the page has seen, in memory for this tab only, keyed by
// the member: a folder seen before opens at once and refreshes quietly. Never
// sessionStorage or localStorage, so nothing outlives the tab or reaches the
// next person to sign in on this browser.

import type { CloudEntry } from "@/lib/nextcloud"

export type Listing = { entries: CloudEntry[]; at: number }

export class ListingError extends Error {
  /** Linking again is the fix: the link expired or is gone. */
  readonly relink: boolean
  /** The portal session ended or changed hands: reload to sign in. */
  readonly reload: boolean
  /** Nextcloud or the network may answer next time; rows already on
   * screen may stay. */
  readonly transient: boolean
  constructor(
    message: string,
    { relink = false, reload = false, transient = false } = {}
  ) {
    super(message)
    this.relink = relink
    this.reload = reload
    this.transient = transient
  }
}

const MAX_FOLDERS = 200
/** A listing younger than this is not fetched again on a visit. */
const FRESH_MS = 10_000
/** At most this many fetches ahead at once, so hovering down a long list
 * does not start a request per row. */
const MAX_PREFETCH = 2

const listings = new Map<string, Listing>()
const pending = new Map<string, Promise<Listing>>()
let prefetching = 0

const key = (member: string, path: string) => `${member}\n${path}`

export const isFresh = (listing: Listing) => Date.now() - listing.at < FRESH_MS

export const cached = (member: string, path: string) =>
  listings.get(key(member, path))

export function remember(member: string, path: string, entries: CloudEntry[]) {
  const k = key(member, path)
  const listing = { entries, at: Date.now() }
  listings.delete(k)
  listings.set(k, listing)
  // The oldest folder goes first; a Map keeps insertion order.
  for (const old of listings.keys()) {
    if (listings.size <= MAX_FOLDERS) break
    listings.delete(old)
  }
  return listing
}

/** Forgets one folder, after Nextcloud said it is gone. */
export function forget(member: string, path: string) {
  listings.delete(key(member, path))
}

/** Forgets every listing: after unlinking, or when the link or the
 * session ended. */
export function forgetAll() {
  listings.clear()
  pending.clear()
}

/** Reads a folder from the portal; two calls for the same folder share one
 * request. */
export function load(member: string, path: string): Promise<Listing> {
  const k = key(member, path)
  const running = pending.get(k)
  if (running) return running
  const request = fetch(`/cloud/list?path=${encodeURIComponent(path)}`, {
    cache: "no-store",
  })
    .then(
      async (response) => {
        // No session cookie: the proxy sends the request to the sign-in page.
        if (response.redirected)
          throw new ListingError("登入已過期，請重新整理頁面", { reload: true })
        const body = (await response.json().catch(() => ({}))) as {
          member?: string
          entries?: CloudEntry[]
          error?: string
          relink?: boolean
          reload?: boolean
        }
        if (!response.ok || !body.entries)
          throw new ListingError(body.error ?? "Nextcloud 暫時連不上", {
            relink: body.relink,
            reload: body.reload,
            transient: response.status >= 500,
          })
        // Someone else signed in on this browser meanwhile: nothing kept for
        // the member this page was drawn for may stay.
        if (body.member !== member) {
          forgetAll()
          throw new ListingError("登入的帳號換了，請重新整理頁面", {
            reload: true,
          })
        }
        return remember(member, path, body.entries)
      },
      () => {
        throw new ListingError("連不上 portal，請檢查網路", {
          transient: true,
        })
      }
    )
    .finally(() => {
      if (pending.get(k) === request) pending.delete(k)
    })
  pending.set(k, request)
  return request
}

/** Fetches a folder ahead of a click, unless it is known, already on its
 * way, or two others are. */
export function prefetch(member: string, path: string) {
  const k = key(member, path)
  if (listings.has(k) || pending.has(k) || prefetching >= MAX_PREFETCH) return
  prefetching += 1
  load(member, path)
    .catch(() => {})
    .finally(() => {
      prefetching -= 1
    })
}
