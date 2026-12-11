import { and, desc, eq, inArray, isNull, or, sql } from "drizzle-orm"
import { z } from "zod"

import { defineAction, Refusal } from "@/lib/actions/define"
import { db } from "@/lib/db"
import {
  galleryPhotoLabelRevisions as revisions,
  galleryPhotoLabels as labels,
  galleryPhotos as photos,
  user,
} from "@/lib/db/schema"
import {
  captionEnabled,
  captionModel,
  captionPhoto,
} from "@/lib/gallery/caption"
import { embedEnabled, embedText } from "@/lib/gallery/embed"
import { getPhotoFile } from "@/lib/gallery/nextcloud"

/** The words search embeds for a photo: the member's description if there
 * is one, else the model's, then every tag. */
export const labelText = sql<string>`trim(concat_ws(' ', coalesce(${labels.description}, ${labels.autoDescription}), array_to_string(${labels.tags} || ${labels.autoTags}, ' ')))`

// Photos whose file is missing; skipped until the server restarts.
const missing = new Set<string>()

/** Captions photos the model has not described yet, a few at once. */
async function captionPending(limit: number) {
  const pending = await db
    .select({ id: photos.id })
    .from(photos)
    .leftJoin(labels, eq(labels.photoId, photos.id))
    .where(isNull(labels.autoAt))
    .orderBy(sql`${photos.createdAt} desc`)
    .limit(limit + missing.size)
  const batch = pending.filter((p) => !missing.has(p.id)).slice(0, limit)
  await Promise.all(
    batch.map(async ({ id }) => {
      const file = await getPhotoFile(id, "large.webp")
      if (!file) {
        missing.add(id)
        return
      }
      const caption = await captionPhoto(
        new Uint8Array(await file.arrayBuffer())
      )
      // An unusable answer still counts as done, so one photo cannot hold up
      // the queue; it keeps no words.
      const auto = {
        autoDescription: caption?.description ?? null,
        autoTags: caption?.tags ?? [],
        autoModel: captionModel(),
        autoAt: new Date(),
      }
      await db
        .insert(labels)
        .values({ photoId: id, ...auto })
        .onConflictDoUpdate({ target: labels.photoId, set: auto })
    })
  )
  return batch.length
}

/** Embeds the words of photos whose words changed since their vector. */
async function embedPendingText(limit: number) {
  const pending = await db
    .select({ photoId: labels.photoId, text: labelText })
    .from(labels)
    .where(
      and(
        sql`${labelText} <> ''`,
        or(
          isNull(labels.textVectorOf),
          sql`${labels.textVectorOf} <> ${labelText}`
        )
      )
    )
    .limit(limit)
  for (const row of pending) {
    const vector = await embedText(row.text)
    await db
      .update(labels)
      .set({ textVector: vector, textVectorOf: row.text })
      .where(eq(labels.photoId, row.photoId))
  }
  return pending.length
}

let running = false

/** Started once per server process: describes new photos and keeps their
 * word vectors current, every 30 seconds and right after a batch with work. */
export function startLabeler() {
  if (running || !(captionEnabled() || embedEnabled())) return
  running = true
  const tick = async () => {
    let next = 30_000
    try {
      let done = 0
      if (captionEnabled()) done += await captionPending(4)
      if (embedEnabled()) done += await embedPendingText(16)
      if (done > 0) next = 0
    } catch (error) {
      console.error("labeler:", error instanceof Error ? error.message : error)
    }
    setTimeout(tick, next)
  }
  setTimeout(tick, 5_000)
}

const tag = z.string().trim().min(1).max(20)
const tagList = z.array(tag).max(20)
const clean = (tags: string[]) => [...new Set(tags.map((t) => t.trim()))]

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

/** Writes a member's words for one photo, keeping what was there before as
 * a revision. */
async function writeLabels(
  tx: Tx,
  photoId: string,
  userId: string,
  change: { description?: string | null; tags?: string[] }
) {
  const [before] = await tx
    .select({
      description: labels.description,
      tags: labels.tags,
      editedBy: labels.editedBy,
      editedAt: labels.editedAt,
    })
    .from(labels)
    .where(eq(labels.photoId, photoId))
    .for("update")
  const next = {
    description:
      change.description !== undefined
        ? change.description || null
        : (before?.description ?? null),
    tags: change.tags !== undefined ? clean(change.tags) : (before?.tags ?? []),
  }
  if (
    before &&
    next.description === before.description &&
    next.tags.join("\n") === before.tags.join("\n")
  )
    return false
  await tx.insert(revisions).values({
    photoId,
    description: before?.description ?? null,
    tags: before?.tags ?? [],
    editedBy: before?.editedBy ?? null,
    editedAt: before?.editedAt ?? new Date(),
  })
  const edit = { ...next, editedBy: userId, editedAt: new Date() }
  await tx
    .insert(labels)
    .values({ photoId, ...edit })
    .onConflictDoUpdate({ target: labels.photoId, set: edit })
  return true
}

async function requirePhotos(ids: string[]) {
  const found = await db
    .select({ id: photos.id })
    .from(photos)
    .where(inArray(photos.id, ids))
  if (found.length !== new Set(ids).size) throw new Refusal("找不到這張照片")
}

export const updatePhotoLabels = defineAction({
  name: "update_photo_labels",
  title: "編輯照片描述與標籤",
  description:
    "Sets the description and tags members wrote for a photo (pass either or both; an empty description clears it, tags replace the list). Any member may edit; the previous version is kept (list_photo_label_revisions) and can be restored. Search ranks these words above the ones a vision model wrote.",
  kind: "mutation",
  idempotent: true,
  input: z.object({
    id: z.uuid(),
    description: z.string().trim().max(500).optional(),
    tags: tagList.optional(),
  }),
  run: async (actor, { id, description, tags }) => {
    await requirePhotos([id])
    const changed = await db.transaction((tx) =>
      writeLabels(tx, id, actor.userId, { description, tags })
    )
    return { id, changed }
  },
})

export const addPhotoTag = defineAction({
  name: "add_photo_tag",
  title: "幫多張照片加標籤",
  description:
    "Adds one tag to several photos at once, e.g. every photo of one event. Photos that already have it are left as they are. Any member; each changed photo keeps its previous version.",
  kind: "mutation",
  idempotent: true,
  input: z.object({ ids: z.array(z.uuid()).min(1).max(200), tag }),
  run: async (actor, { ids, tag: name }) => {
    const unique = [...new Set(ids)]
    await requirePhotos(unique)
    const changed = await db.transaction(async (tx) => {
      let n = 0
      for (const id of unique) {
        const [row] = await tx
          .select({ tags: labels.tags })
          .from(labels)
          .where(eq(labels.photoId, id))
        const current = row?.tags ?? []
        if (current.includes(name)) continue
        if (
          await writeLabels(tx, id, actor.userId, { tags: [...current, name] })
        )
          n++
      }
      return n
    })
    return { tag: name, changed }
  },
})

export const listPhotoLabelRevisions = defineAction({
  name: "list_photo_label_revisions",
  title: "照片描述的修改紀錄",
  description:
    "Earlier versions of the description and tags members wrote for a photo, newest first, with who wrote each and when. Pass a revision id to restore_photo_labels to bring one back.",
  kind: "query",
  input: z.object({ id: z.uuid() }),
  run: async (_actor, { id }) => {
    const rows = await db
      .select({
        id: revisions.id,
        description: revisions.description,
        tags: revisions.tags,
        editedAt: revisions.editedAt,
        editedBy: { id: user.id, name: user.name },
      })
      .from(revisions)
      .leftJoin(user, eq(user.id, revisions.editedBy))
      .where(eq(revisions.photoId, id))
      .orderBy(desc(revisions.editedAt), desc(revisions.id))
      .limit(50)
    return {
      revisions: rows.map((r) => ({
        ...r,
        editedBy: r.editedBy?.id ? r.editedBy : null,
      })),
    }
  },
})

export const restorePhotoLabels = defineAction({
  name: "restore_photo_labels",
  title: "還原照片描述",
  description:
    "Brings back an earlier description and tags of a photo (a revision id from list_photo_label_revisions), as a new edit by the caller; the version it replaces is kept too.",
  kind: "mutation",
  idempotent: true,
  input: z.object({ revisionId: z.uuid() }),
  run: async (actor, { revisionId }) => {
    const [old] = await db
      .select()
      .from(revisions)
      .where(eq(revisions.id, revisionId))
    if (!old) throw new Refusal("找不到這個版本")
    await db.transaction((tx) =>
      writeLabels(tx, old.photoId, actor.userId, {
        description: old.description,
        tags: old.tags,
      })
    )
    return { id: old.photoId }
  },
})
