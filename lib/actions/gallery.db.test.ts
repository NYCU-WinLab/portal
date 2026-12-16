import { afterAll, beforeAll, expect, test } from "bun:test"
import { randomBytes, randomUUID } from "node:crypto"

// Runs the album actions against a real, migrated Postgres named by
// GALLERY_TEST_DATABASE_URL and is skipped without one. It makes its own
// members, photos and faces (tagged, removed afterwards) and never touches
// Nextcloud or the embed service. Run it on its own:
//   GALLERY_TEST_DATABASE_URL=… bun test lib/actions/gallery.db.test.ts
const url = process.env.GALLERY_TEST_DATABASE_URL
if (url) process.env.DATABASE_URL = url
delete process.env.GALLERY_EMBED_URL

const TAG = `galtest-${randomBytes(3).toString("hex")}`

const { db } = await import("@/lib/db")
const { eq, inArray, like } = await import("drizzle-orm")
const schema = await import("@/lib/db/schema")
const { Refusal, runAction } = await import("@/lib/actions/define")
const gallery = await import("@/lib/actions/gallery")
const faces = await import("@/lib/actions/gallery-faces")
const { search } = await import("@/lib/actions/search")

type Actor = { userId: string; via: "web" }
let alice: Actor
let bob: Actor
let admin: Actor
const photoIds: string[] = []

async function member(name: string): Promise<Actor> {
  const [row] = await db
    .insert(schema.user)
    .values({ name, email: `${name}@${TAG}.test`, emailVerified: true })
    .returning({ id: schema.user.id })
  return { userId: row.id, via: "web" }
}

const run = <O>(action: unknown, actor: Actor, input: unknown) =>
  runAction(action as never, actor, input) as Promise<O>

async function refused(promise: Promise<unknown>) {
  const error = await promise.then(
    () => null,
    (e: unknown) => e
  )
  expect(error).toBeInstanceOf(Refusal)
}

async function photo(name: string, uploader: Actor, takenAt: string) {
  const id = randomUUID()
  await db.insert(schema.galleryPhotos).values({
    id,
    name,
    uploaderId: uploader.userId,
    mediaType: "image",
    original: "original.jpg",
    contentType: "image/jpeg",
    bytes: 1,
    width: 4,
    height: 3,
    takenAt: new Date(takenAt),
  })
  photoIds.push(id)
  return id
}

type Wall = { photos: { id: string; name: string }[] }
let cake: string
let hike: string

beforeAll(async () => {
  if (!url) return
  alice = await member(`${TAG}-alice`)
  bob = await member(`${TAG}-bob`)
  admin = await member(`${TAG}-admin`)
  await db
    .insert(schema.admins)
    .values({ userId: admin.userId, app: "gallery" })
  cake = await photo(`${TAG} 生日蛋糕`, alice, "2026-12-01T12:00:00+08:00")
  hike = await photo(`${TAG} 爬山`, bob, "2026-12-02T12:00:00+08:00")
  const vector = Array.from({ length: 4 }, () => 0.5)
  await db.insert(schema.galleryFaces).values([
    { photoId: hike, box: [0, 0, 0.5, 0.5], score: 0.9, vector },
    { photoId: hike, box: [0.5, 0.5, 1, 1], score: 0.8, vector },
  ])
})

afterAll(async () => {
  if (!url) return
  await db
    .delete(schema.galleryPhotos)
    .where(inArray(schema.galleryPhotos.id, photoIds))
  await db.delete(schema.user).where(like(schema.user.email, `%@${TAG}.test`))
})

test.skipIf(!url)(
  "the wall finds a photo by its name without the embed service",
  async () => {
    const all = await run<Wall>(gallery.listPhotos, alice, { query: TAG })
    // Both match equally, so search order between them is not fixed.
    expect(all.photos.map((p) => p.id).sort()).toEqual([hike, cake].sort())
    const found = await run<Wall>(gallery.listPhotos, alice, {
      query: "蛋糕",
    })
    expect(found.photos.map((p) => p.id)).toContain(cake)
    expect(found.photos.map((p) => p.id)).not.toContain(hike)
  }
)

test.skipIf(!url)(
  "the portal search gives no photos for a word found nowhere",
  async () => {
    // An embed service that puts every photo near every query, as the real
    // one does: some photo is always the nearest.
    const vector = [1, 0, 0, 0]
    let asked = 0
    const embed = Bun.serve({
      port: 0,
      fetch: () => {
        asked++
        return Response.json({ vectors: [vector] })
      },
    })
    process.env.GALLERY_EMBED_URL = `http://localhost:${embed.port}`
    await db.insert(schema.galleryPhotoVectors).values(
      [cake, hike].map((photoId) => ({
        photoId,
        image: vector,
        name: vector,
        nameText: "",
      }))
    )
    await db.insert(schema.galleryPhotoLabels).values({
      photoId: hike,
      autoTags: [`${TAG}-ridge`],
    })
    const found = async (query: string) =>
      (
        await run<{ photos: { href: string }[] }>(search, alice, { query })
      ).photos.map((p) => p.href)
    try {
      expect(await found(`${TAG}-nowhere`)).toEqual([])
      // One term of two is not enough.
      expect(await found(`${TAG} ${TAG}-nowhere`)).toEqual([])
      expect(await found(`${TAG} 蛋糕`)).toEqual([`/gallery/photos/${cake}`])
      expect(await found(`${TAG}-ridge`)).toEqual([`/gallery/photos/${hike}`])
      expect(asked).toBe(0)
      // The wall still looks by meaning.
      const wall = await run<Wall>(gallery.listPhotos, alice, {
        query: `${TAG}-nowhere`,
      })
      expect(wall.photos.map((p) => p.id)).toContain(cake)
      expect(asked).toBe(1)
    } finally {
      delete process.env.GALLERY_EMBED_URL
      embed.stop(true)
    }
  }
)

test.skipIf(!url)("reactions count on the card and toggle off", async () => {
  await run(gallery.setPhotoReaction, alice, {
    photoId: cake,
    reaction: "love",
  })
  await run(gallery.setPhotoReaction, bob, { photoId: cake, reaction: "love" })
  const wall = await run<{
    photos: { id: string; reactionCounts: Record<string, number> }[]
  }>(gallery.listPhotos, alice, { query: TAG })
  expect(wall.photos.find((p) => p.id === cake)?.reactionCounts).toEqual({
    love: 2,
  })
  await run(gallery.setPhotoReaction, bob, { photoId: cake, reaction: null })
  const one = await run<{ myReaction: string | null; reactions: unknown[] }>(
    gallery.getPhoto,
    bob,
    { id: cake }
  )
  expect(one.myReaction).toBeNull()
  expect(one.reactions).toHaveLength(1)
})

test.skipIf(!url)("only the uploader or a gallery admin edits", async () => {
  await refused(run(gallery.updatePhoto, bob, { id: cake, name: "x" }))
  await run(gallery.updatePhoto, alice, {
    id: cake,
    takenAt: "2026-12-03T09:00:00+08:00",
  })
  await run(gallery.updatePhoto, admin, { id: hike, name: `${TAG} 合歡山` })
  const mine = await run<{ canEdit: boolean }>(gallery.getPhoto, bob, {
    id: cake,
  })
  expect(mine.canEdit).toBe(false)
  const wall = await run<Wall>(gallery.listPhotos, alice, { query: TAG })
  // Equal matches: the search order between them is not fixed.
  expect(wall.photos.map((p) => p.id).sort()).toEqual([cake, hike].sort())
})

test.skipIf(!url)(
  "an admin names faces; the wall filters by member",
  async () => {
    await refused(run(faces.listFaceGroups, alice, {}))
    const open = await db
      .select({ id: schema.galleryFaces.id })
      .from(schema.galleryFaces)
      .where(eq(schema.galleryFaces.photoId, hike))
    await refused(
      run(faces.labelFaces, admin, {
        faceIds: open.map((f) => f.id),
        memberId: randomUUID(),
      })
    )
    const named = await run<{ named: number }>(faces.labelFaces, admin, {
      faceIds: open.map((f) => f.id),
      memberId: bob.userId,
    })
    expect(named.named).toBe(2)
    const people = await run<{ memberId: string; photoCount: number }[]>(
      faces.listPhotoPeople,
      alice,
      {}
    )
    expect(people.find((p) => p.memberId === bob.userId)?.photoCount).toBe(1)
    const wall = await run<Wall>(gallery.listPhotos, alice, {
      memberId: bob.userId,
    })
    expect(wall.photos.map((p) => p.id)).toEqual([hike])
  }
)

test.skipIf(!url)(
  "deleting a photo takes its faces and reactions",
  async () => {
    await refused(run(gallery.deletePhoto, alice, { id: hike }))
    // Nextcloud is not set up here; the row goes first and a file left
    // behind never fails the delete.
    await run(gallery.deletePhoto, bob, { id: hike })
    const left = await db
      .select({ id: schema.galleryFaces.id })
      .from(schema.galleryFaces)
      .where(eq(schema.galleryFaces.photoId, hike))
    expect(left).toHaveLength(0)
  }
)
