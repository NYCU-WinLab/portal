import { eq, isNull, ne, or, sql, type SQLWrapper } from "drizzle-orm"

import { db } from "@/lib/db"
import {
  galleryPhotoLabels as labels,
  galleryPhotoVectors as photoVectors,
  galleryPhotos as photos,
  user,
} from "@/lib/db/schema"
import {
  embedEnabled,
  embedText,
  embedPhoto,
  embedQuery,
} from "@/lib/gallery/embed"
import { getPhotoFile } from "@/lib/gallery/nextcloud"
import { searchTerms } from "@/lib/wiki/pages"

// Search: every term of the query (searchTerms) is looked for in a photo's
// words, and the whole query is compared by meaning. A term found in what a
// member wrote counts most, then the photo's name and the people in it, then
// the uploader, then the model's tags and description. By meaning, a photo
// scores (q dot image) + 0.3 (q dot name) + TEXT_WEIGHT (q dot its words).
// Cards that hold every term come first, then the rest by the sum of both.
// Meaning only ranks photos against each other: some photo is always nearest,
// even to a word that means nothing, and its raw scores for such a word
// overlap those of real ones. A caller that must be able to find nothing asks
// for wordsOnly.
const NAME_WEIGHT = 0.3
const TEXT_WEIGHT = 0.6
const KEEP_ABOVE_SD = 1.5
const MAX_RESULTS = 96
const MIN_FOR_CUTOFF = 20
const FIELD_WEIGHT = {
  tags: 6,
  description: 5,
  name: 4,
  people: 4,
  uploader: 3,
  autoTags: 2,
  autoDescription: 1,
} as const
// How much a standard deviation of meaning is worth against one field hit.
const MEANING_WEIGHT = 1.5

/** Cards that match query, best first: the id each wall card shows (a
 * sequence's first photo's sequence, or the photo). wordsOnly keeps just the
 * cards that hold every term, and never asks the embed service. */
export async function searchCards(query: string, wordsOnly = false) {
  const terms = searchTerms(query)
  let vector: number[] | null = null
  if (!wordsOnly && embedEnabled())
    vector = await embedQuery(query).catch(() => null)
  const q = vector && sql`${`{${vector.join(",")}}`}::real[]`
  const dot = (column: SQLWrapper) =>
    q
      ? sql<number>`coalesce((select sum(a * b) from unnest(${column}, ${q}) as t(a, b)), 0)`
      : sql<number>`0::real`
  const rows = await db
    .select({
      card: sql<string>`coalesce(${photos.sequenceId}, ${photos.id})`,
      name: photos.name,
      uploader: user.name,
      people: sql<
        string[]
      >`coalesce((select array_agg(distinct m.name) from gallery_faces f join users m on m.id = f.member_id where f.photo_id = ${photos.id}), '{}')`,
      description: labels.description,
      tags: labels.tags,
      autoDescription: labels.autoDescription,
      autoTags: labels.autoTags,
      hasVector: sql<boolean>`${photoVectors.photoId} is not null`,
      // Without a query vector every dot is 0, so skip the weights: untyped
      // parameters next to an integer 0 are inferred as integer and 0.3 fails.
      meaning: q
        ? sql<number>`${dot(photoVectors.image)} + ${NAME_WEIGHT}::real * ${dot(photoVectors.name)} + ${TEXT_WEIGHT}::real * ${dot(labels.textVector)}`
        : sql<number>`0::real`,
    })
    .from(photos)
    .leftJoin(user, eq(user.id, photos.uploaderId))
    .leftJoin(photoVectors, eq(photoVectors.photoId, photos.id))
    .leftJoin(labels, eq(labels.photoId, photos.id))

  // Meaning as standard deviations above this search's own average.
  const scored = rows.filter((row) => q && row.hasVector)
  const values = scored.map((row) => Number(row.meaning))
  const mean = values.reduce((a, b) => a + b, 0) / (values.length || 1)
  const sd =
    Math.sqrt(
      values.reduce((a, b) => a + (b - mean) ** 2, 0) / (values.length || 1)
    ) || 1
  const useMeaning = scored.length >= 2
  const cutoff = scored.length < MIN_FOR_CUTOFF ? -Infinity : KEEP_ABOVE_SD

  const cards = new Map<string, { all: boolean; words: number; z: number }>()
  for (const row of rows) {
    const fields: [keyof typeof FIELD_WEIGHT, string][] = [
      ["tags", (row.tags ?? []).join(" ")],
      ["description", row.description ?? ""],
      ["name", row.name],
      ["people", row.people.join(" ")],
      ["uploader", row.uploader ?? ""],
      ["autoTags", (row.autoTags ?? []).join(" ")],
      ["autoDescription", row.autoDescription ?? ""],
    ]
    let words = 0
    let found = 0
    for (const term of terms) {
      const best = Math.max(
        0,
        ...fields
          .filter(([, text]) => text.toLowerCase().includes(term))
          .map(([field]) => FIELD_WEIGHT[field])
      )
      words += best
      if (best > 0) found++
    }
    const z =
      useMeaning && row.hasVector
        ? (Number(row.meaning) - mean) / sd
        : -Infinity
    // No word hit and no meaning score (z is -Infinity) never counts, even
    // while the cutoff is off: that is the text-only fallback.
    if (found === 0 && (z === -Infinity || z < cutoff)) continue
    const all = terms.length > 0 && found === terms.length
    if (wordsOnly && !all) continue
    const card = cards.get(row.card)
    if (!card) cards.set(row.card, { all, words, z })
    else {
      card.all ||= all
      card.words = Math.max(card.words, words)
      card.z = Math.max(card.z, z)
    }
  }
  const score = (c: { words: number; z: number }) =>
    c.words + MEANING_WEIGHT * (Number.isFinite(c.z) ? c.z : 0)
  return [...cards]
    .sort(
      ([, a], [, b]) => Number(b.all) - Number(a.all) || score(b) - score(a)
    )
    .slice(0, MAX_RESULTS)
    .map(([card]) => card)
}

let running = false
// Photos whose file is missing; skipped until the server restarts so they
// cannot hold up the queue.
const missing = new Set<string>()

/** Embeds photos that have no vectors yet, or whose name changed since.
 * One photo at a time; returns how many it did. */
async function embedPending(limit: number) {
  const pending = await db
    .select({
      id: photos.id,
      name: photos.name,
      hasVector: sql<boolean>`${photoVectors.photoId} is not null`,
    })
    .from(photos)
    .leftJoin(photoVectors, eq(photoVectors.photoId, photos.id))
    .where(
      or(isNull(photoVectors.photoId), ne(photoVectors.nameText, photos.name))
    )
    .orderBy(sql`${photos.createdAt} desc`)
    .limit(limit + missing.size)
  let done = 0
  for (const photo of pending
    .filter((p) => !missing.has(p.id))
    .slice(0, limit)) {
    if (photo.hasVector) {
      const name = await embedText(photo.name)
      await db
        .update(photoVectors)
        .set({ name, nameText: photo.name, updatedAt: new Date() })
        .where(eq(photoVectors.photoId, photo.id))
      done++
      continue
    }
    const file = await getPhotoFile(photo.id, "large.webp")
    if (!file) {
      missing.add(photo.id)
      continue
    }
    const vectors = await embedPhoto(
      new Uint8Array(await file.arrayBuffer()),
      photo.name
    )
    await db
      .insert(photoVectors)
      .values({ photoId: photo.id, ...vectors, nameText: photo.name })
      .onConflictDoUpdate({
        target: photoVectors.photoId,
        set: { ...vectors, nameText: photo.name, updatedAt: new Date() },
      })
    done++
  }
  return done
}

/** Started once per server process: keeps vectors in step with photos,
 * checking every 30 seconds and right after a batch that found work. */
export function startEmbedder() {
  if (!embedEnabled() || running) return
  running = true
  const tick = async () => {
    let next = 30_000
    try {
      if ((await embedPending(4)) > 0) next = 0
    } catch (error) {
      console.error("embedder:", error instanceof Error ? error.message : error)
    }
    setTimeout(tick, next)
  }
  setTimeout(tick, 5_000)
}
