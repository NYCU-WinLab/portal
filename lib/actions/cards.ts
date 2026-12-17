import { z } from "zod"

import { getApproveDocument } from "@/lib/actions/approve"
import { getBentoOrder } from "@/lib/actions/bento"
import { type Action, type Actor, runAction } from "@/lib/actions/define"
import { getFileInfo } from "@/lib/actions/files"
import { getPhoto } from "@/lib/actions/gallery"
import { getMeme } from "@/lib/actions/gallery-memes"
import { nowPlaying } from "@/lib/actions/music"
import { getPlaylistSongs } from "@/lib/actions/music-playlists"
import { getMeeting } from "@/lib/actions/rooms"
import { getTrip } from "@/lib/actions/trip"
import { getWikiPage } from "@/lib/actions/wiki"
import {
  type CardKind,
  hrefOf,
  idAt,
  linksIn,
  type Ref,
  refKey,
  refsLabel,
  type ShownCard,
} from "@/lib/chat/refs"
import { emitErrorLog } from "@/lib/otel"
import { Refusal } from "@/lib/refusal"

// Cards in chat messages (issue 662). A message holds only kinds and ids;
// each viewer's page reads the objects as that viewer, through the objects'
// own get actions, so a card shows nothing its page would not.

/** The actions with a card. A function: some of these modules import chat.ts,
 * which imports this one, so nothing here may run while they load. */
export const cardActions = () =>
  [
    getPhoto,
    getBentoOrder,
    getMeeting,
    getFileInfo,
    nowPlaying,
    getWikiPage,
    getApproveDocument,
    getTrip,
    getPlaylistSongs,
    getMeme,
  ] as Action[]

const actionOf = (kind: CardKind) =>
  cardActions().find((a) => a.card?.kind === kind)

/** Whether this can name an object at all; whether there is one, and who may
 * see it, is for each reader's card to say. */
export function isRef({ kind, id }: Ref) {
  const action = actionOf(kind)
  return (
    !!action?.card &&
    id.length <= 300 &&
    !action.card.not?.test(id) &&
    action.input.safeParse(action.card.input(id)).success
  )
}

function refAt(url: URL): Ref | null {
  const home = process.env.BETTER_AUTH_URL
  if (!home || url.origin !== new URL(home).origin) return null
  for (const { card } of cardActions()) {
    const id = card && idAt(card.path, url)
    if (id && isRef({ kind: card.kind, id })) return { kind: card.kind, id }
  }
  return null
}

/** The portal objects a text links to. */
export const refsIn = (text: string) =>
  linksIn(text, refAt).map(({ found }) => found)

/** A text without the links its cards stand for. */
export function withoutCards(text: string, refs: Ref[]) {
  const drawn = new Set(refs.map(refKey))
  let left = text
  for (const { found, start, end } of linksIn(text, refAt).reverse())
    if (drawn.has(refKey(found))) left = left.slice(0, start) + left.slice(end)
  return left === text ? text : left.replace(/[ \t]+$/gm, "").trim()
}

async function readCard(actor: Actor, { kind, id }: Ref): Promise<ShownCard> {
  const action = actionOf(kind)
  const card = action?.card
  if (!card) return { state: "hidden" }
  try {
    const found = await runAction(action, actor, card.input(id))
    return {
      state: "shown",
      href: hrefOf(card.path, id),
      ...card.render(found, actor),
    }
  } catch (error) {
    // No such object and one kept from this viewer read the same.
    if (error instanceof Refusal || error instanceof z.ZodError)
      return { state: "hidden" }
    emitErrorLog(error, { step: "chat card", kind })
    return { state: "failed", href: hrefOf(card.path, id) }
  }
}

/** The cards of a page of messages as this viewer sees them, by refKey, each
 * object read once. Never keep these: they are this viewer's alone. */
export async function readCards(actor: Actor, refs: Ref[]) {
  const once = [...new Map(refs.map((r) => [refKey(r), r]))]
  return Object.fromEntries(
    await Promise.all(
      once.map(async ([key, ref]) => [key, await readCard(actor, ref)] as const)
    )
  )
}

/** How a message reads where no card can be drawn (a quote, a notification):
 * its words without the links of its cards, else what the cards are. */
export const plainText = (body: string, refs: Ref[]) =>
  withoutCards(body, refs) || refsLabel(refs)
