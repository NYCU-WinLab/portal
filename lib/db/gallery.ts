import { sql } from "drizzle-orm"
import {
  check,
  index,
  integer,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core"

import { user } from "@/lib/db/auth-schema"

export const galleryMediaTypes = ["image", "video"] as const
export const galleryReactions = [
  "like",
  "love",
  "haha",
  "wow",
  "sad",
  "angry",
  "point",
  "cheers",
] as const
export type GalleryReaction = (typeof galleryReactions)[number]

const list = (values: readonly string[]) =>
  values.map((value) => `'${value}'`).join(", ")

// One uploaded photo or video in the lab album (/gallery). The files live
// in Nextcloud under gallery/<id>/ (lib/gallery/nextcloud.ts); this row only names them. Photos
// uploaded together share a sequence and show as one card on the wall.
export const galleryPhotos = pgTable(
  "gallery_photos",
  {
    id: uuid().primaryKey().defaultRandom(),
    name: text().notNull(),
    uploaderId: uuid().references(() => user.id, { onDelete: "set null" }),
    mediaType: text().notNull(),
    /** File name of the original under gallery/<id>/, e.g. original.jpg. */
    original: text().notNull(),
    contentType: text().notNull(),
    bytes: integer().notNull(),
    width: integer().notNull(),
    height: integer().notNull(),
    durationSeconds: real(),
    sequenceId: uuid(),
    sequenceIndex: integer().notNull().default(0),
    takenAt: timestamp({ withTimezone: true }).notNull(),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check(
      "gallery_photos_media_type",
      sql.raw(`media_type in (${list(galleryMediaTypes)})`)
    ),
    index("gallery_photos_taken_at").on(table.takenAt),
    index("gallery_photos_sequence").on(table.sequenceId, table.sequenceIndex),
    index("gallery_photos_uploader").on(table.uploaderId),
  ]
)

// One reaction per member per photo; picking another replaces it.
export const galleryPhotoReactions = pgTable(
  "gallery_photo_reactions",
  {
    photoId: uuid()
      .notNull()
      .references(() => galleryPhotos.id, { onDelete: "cascade" }),
    userId: uuid()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    reaction: text().notNull(),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.photoId, table.userId] }),
    check(
      "gallery_photo_reactions_known",
      sql.raw(`reaction in (${list(galleryReactions)})`)
    ),
  ]
)

// What a photo shows and what it is called, as EmbeddingGemma 2 vectors,
// for search by meaning. The embedder fills rows in the background; nameText
// is the name the name vector was made from, so a rename gets a new one.
export const galleryPhotoVectors = pgTable("gallery_photo_vectors", {
  photoId: uuid()
    .primaryKey()
    .references(() => galleryPhotos.id, { onDelete: "cascade" }),
  image: real().array().notNull(),
  name: real().array().notNull(),
  nameText: text().notNull(),
  updatedAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
})

// What a photo is about, in words: a description and tags written by a
// vision model (auto*), and ones a member wrote (description, tags), which
// search ranks above the model's. Every member edit keeps the previous
// version in gallery_photo_label_revisions. textVector embeds the words
// search uses (textVectorOf), so an edit or a new caption gets a new one.
export const galleryPhotoLabels = pgTable("gallery_photo_labels", {
  photoId: uuid()
    .primaryKey()
    .references(() => galleryPhotos.id, { onDelete: "cascade" }),
  autoDescription: text(),
  autoTags: text()
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  autoModel: text(),
  autoAt: timestamp({ withTimezone: true }),
  description: text(),
  tags: text()
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  editedBy: uuid().references(() => user.id, { onDelete: "set null" }),
  editedAt: timestamp({ withTimezone: true }),
  textVector: real().array(),
  textVectorOf: text(),
})

// A member's description and tags as they were before an edit, newest last;
// restoring one writes it back as a new edit.
export const galleryPhotoLabelRevisions = pgTable(
  "gallery_photo_label_revisions",
  {
    id: uuid().primaryKey().defaultRandom(),
    photoId: uuid()
      .notNull()
      .references(() => galleryPhotos.id, { onDelete: "cascade" }),
    description: text(),
    tags: text().array().notNull(),
    editedBy: uuid().references(() => user.id, { onDelete: "set null" }),
    editedAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    index("gallery_photo_label_revisions_photo").on(
      table.photoId,
      table.editedAt
    ),
  ]
)

export const galleryFaceLabelers = ["admin", "auto"] as const

// A face found in a photo (the embed service's /galleryFaces), with its ArcFace vector. An
// admin names whose it is; the matcher then names faces close to one an
// admin named. labeledBy says who decided: admin, auto, or null when nobody
// has. An admin may also set it to admin with no member, meaning "not
// anyone to name" (a stranger, or not a face), which the matcher leaves be.
export const galleryFaces = pgTable(
  "gallery_faces",
  {
    id: uuid().primaryKey().defaultRandom(),
    photoId: uuid()
      .notNull()
      .references(() => galleryPhotos.id, { onDelete: "cascade" }),
    /** x1, y1, x2, y2 as fractions of the photo's width and height. */
    box: real().array().notNull(),
    score: real().notNull(),
    vector: real().array().notNull(),
    memberId: uuid().references(() => user.id, { onDelete: "set null" }),
    labeledBy: text(),
    labeledAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check(
      "gallery_faces_labeled_by",
      sql.raw(`labeled_by in (${list(galleryFaceLabelers)})`)
    ),
    index("gallery_faces_photo").on(table.photoId),
    index("gallery_faces_member").on(table.memberId),
  ]
)

// Photos the face finder has looked at, faces or not, so it does each once.
export const galleryFaceScans = pgTable("gallery_face_scans", {
  photoId: uuid()
    .primaryKey()
    .references(() => galleryPhotos.id, { onDelete: "cascade" }),
  faceCount: integer().notNull(),
  scannedAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
})

// A meme in the gallery's meme area (issue 704): a picture, an animated GIF
// or a short silent clip members save to send in chat again.
// The files live in Nextcloud under memes/<id>/ (lib/gallery/meme-media.ts):
// full.webp for a picture (animated or not), clip.mp4 for a clip, thumb.webp
// for both. sourceUrl is where it was found, when someone knows.
export const galleryMemes = pgTable(
  "gallery_memes",
  {
    id: uuid().primaryKey().defaultRandom(),
    name: text().notNull(),
    uploaderId: uuid().references(() => user.id, { onDelete: "set null" }),
    mediaType: text().notNull(),
    width: integer().notNull(),
    height: integer().notNull(),
    durationSeconds: real(),
    bytes: integer().notNull(),
    sourceUrl: text(),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check(
      "gallery_memes_media_type",
      sql.raw(`media_type in (${list(galleryMediaTypes)})`)
    ),
    index("gallery_memes_created_at").on(table.createdAt),
  ]
)
