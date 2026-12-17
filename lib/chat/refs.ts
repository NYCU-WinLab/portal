import type { CardView } from "@/lib/chat/cards"

// A reference in a chat message to something in the portal (issue 662): its
// kind and id, never its title. What it looks like is read again for each
// viewer, as them (lib/actions/cards.ts). Pure, for both sides.

export const cardKinds = [
  "photo",
  "bento",
  "meeting",
  "file",
  "music",
  "wiki",
  "approve",
  "trip",
  "playlist",
  "meme",
] as const
export type CardKind = (typeof cardKinds)[number]
export type Ref = { kind: CardKind; id: string }

/** Most references one message carries. */
export const MAX_REFS = 4

/** What each kind is called: alone (the link to open it), and pointed at (the
 * line for someone who may not see it). */
export const kindNames: Record<CardKind, { name: string; one: string }> = {
  photo: { name: "照片", one: "這張照片" },
  bento: { name: "便當單", one: "這張便當單" },
  meeting: { name: "會議", one: "這場會議" },
  file: { name: "雲端檔案", one: "這個檔案" },
  music: { name: "現在播放", one: "現在播放的歌" },
  wiki: { name: "Wiki 頁", one: "這頁 Wiki" },
  approve: { name: "簽核文件", one: "這份文件" },
  trip: { name: "出差", one: "這趟出差" },
  playlist: { name: "歌單", one: "這個歌單" },
  meme: { name: "梗圖", one: "這張梗圖" },
}

/** A kind from a newer version, read by one still running beside it. */
const unknown = { name: "卡片", one: "這張卡片" }
export const nameOf = (kind: string): { name: string; one: string } =>
  Object.hasOwn(kindNames, kind) ? kindNames[kind as CardKind] : unknown

export const refKey = (ref: { kind: string; id: string }) =>
  `${ref.kind}:${ref.id}`

/** "photo:<id>" back as a reference, or null. */
export function refOf(key: string | undefined): Ref | null {
  const [, kind, id] = /^([a-z]+):(.{1,300})$/.exec(key ?? "") ?? []
  return cardKinds.includes(kind as CardKind)
    ? { kind: kind as CardKind, id }
    : null
}

/** How a message with only cards reads where no card can be drawn, such as a
 * notification: what they are, never their titles. */
export const refsLabel = (refs: { kind: string }[]) =>
  refs.length
    ? `[${[...new Set(refs.map((r) => nameOf(r.kind).name))].join("、")}]`
    : ""

/** Each once, the first few. */
export const uniqueRefs = (refs: Ref[]) =>
  [...new Map(refs.map((r) => [refKey(r), r])).values()].slice(0, MAX_REFS)

// An object's address, as its action's card gives it: "/trip/:id",
// "/wiki/:id+" (the id may hold slashes), "/meetings?m=:id", or "/music" for
// the one thing there is, whose id is "now".
const ONLY = "now"

export function hrefOf(path: string, id: string) {
  if (path.includes(":id+"))
    return path.replace(":id+", id.split("/").map(encodeURIComponent).join("/"))
  return path.replace(":id", encodeURIComponent(id))
}

/** The id an address names under this path, or null. One that says more (a
 * section, a form to open) is no plain address of the object: a card would
 * lose that, so it stays a link. */
export function idAt(path: string, url: URL): string | null {
  const [pathname, query] = path.split("?")
  const here = url.pathname.replace(/\/+$/, "")
  const extra = [...url.searchParams.keys()].length - (query ? 1 : 0)
  if (extra > 0 || url.hash) return null
  const read = (text: string) => {
    try {
      return decodeURIComponent(text)
    } catch {
      return null
    }
  }
  if (query) {
    const [name] = query.split("=")
    return here === pathname ? url.searchParams.get(name) || null : null
  }
  if (!pathname.includes(":id")) return here === pathname ? ONLY : null
  const [before] = pathname.split(":id")
  if (!here.startsWith(before)) return null
  const rest = here.slice(before.length)
  if (!rest || (rest.includes("/") && !pathname.endsWith("+"))) return null
  return read(rest)
}

// Chinese puts no space after a link, so one ends at full-width punctuation.
const LINK = /https?:\/\/[^\s<>"，。、；：！？（）「」『』【】《》〈〉…]+/gi

/** The links of a text that find turns into something, with where they are. */
export function linksIn<T>(text: string, find: (url: URL) => T | null) {
  return [...text.matchAll(LINK)].flatMap((m) => {
    const address = m[0].replace(/[.,;:!?)\]]+$/, "")
    const found = URL.canParse(address) ? find(new URL(address)) : null
    return found
      ? [{ found, start: m.index, end: m.index + address.length }]
      : []
  })
}

/** A card as one viewer may see it. hidden: they may not, or it is gone, and
 * nothing more is said. failed: it could not be read just now. */
export type ShownCard =
  | ({ state: "shown"; href: string } & CardView)
  | { state: "hidden" }
  | { state: "failed"; href: string }

/** The page that sends a card: pick a conversation and send. */
export const sendToChat = (card: Ref) =>
  `/chat/share?card=${encodeURIComponent(refKey(card))}`
