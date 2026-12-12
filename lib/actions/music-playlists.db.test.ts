import { afterAll, beforeAll, expect, test } from "bun:test"
import { randomBytes } from "node:crypto"

// Runs the playlist actions against a real, migrated Postgres named by
// PLAYLIST_TEST_DATABASE_URL and is skipped without one. It makes its own
// members and tracks (tagged, removed afterwards) and turns autoplay off so
// no test asks YouTube for anything. It queues songs, so use a database no
// player follows. Run it on its own:
//   PLAYLIST_TEST_DATABASE_URL=… bun test lib/actions/music-playlists.db.test.ts
const url = process.env.PLAYLIST_TEST_DATABASE_URL
if (url) process.env.DATABASE_URL = url

const TAG = `pltest-${randomBytes(3).toString("hex")}`

const { db } = await import("@/lib/db")
const { and, asc, eq, inArray, like } = await import("drizzle-orm")
const schema = await import("@/lib/db/schema")
const { Refusal, runAction } = await import("@/lib/actions/define")
const pl = await import("@/lib/actions/music-playlists")

type Actor = { userId: string; via: "web" }
let alice: Actor
let bob: Actor
// Eleven-character ids, the shape of a YouTube video id, unique to this run.
const ids = Array.from({ length: 5 }, (_, i) =>
  `${TAG.slice(-6)}x${i}`.padEnd(11, "z")
)
const [t0, t1, t2, t3, t4] = ids

async function member(name: string): Promise<Actor> {
  const [row] = await db
    .insert(schema.user)
    .values({ name, email: `${name}@${TAG}.test`, emailVerified: true })
    .returning({ id: schema.user.id })
  return { userId: row.id, via: "web" }
}

const run = <I, O>(
  action: { run: (a: Actor, i: I) => Promise<O> },
  actor: Actor,
  input: unknown
) => runAction(action as never, actor, input) as Promise<O>

async function order(actor: Actor, playlistId: string) {
  const { songs } = await run(pl.getPlaylistSongs, actor, { playlistId })
  return songs.map(({ track }) => track.videoId)
}

async function refused(promise: Promise<unknown>) {
  const error = await promise.then(
    () => null,
    (e: unknown) => e
  )
  expect(error).toBeInstanceOf(Refusal)
  return (error as Error).message
}

beforeAll(async () => {
  if (!url) return
  alice = await member(`${TAG}-alice`)
  bob = await member(`${TAG}-bob`)

  await db.insert(schema.musicTracks).values(
    ids.map((videoId, i) => ({
      videoId,
      title: `${TAG} song ${i}`,
      artist: "test",
      durationS: 200,
    }))
  )
  await db
    .insert(schema.musicPlayer)
    .values({ id: 1, autoplay: false })
    .onConflictDoUpdate({
      target: schema.musicPlayer.id,
      set: { autoplay: false },
    })
})

afterAll(async () => {
  if (!url) return
  const items = await db
    .select({ id: schema.musicQueueItems.id })
    .from(schema.musicQueueItems)
    .where(inArray(schema.musicQueueItems.videoId, ids))
  if (items.length)
    await db.delete(schema.musicActivities).where(
      inArray(
        schema.musicActivities.itemId,
        items.map((i) => i.id)
      )
    )
  await db
    .delete(schema.musicQueueItems)
    .where(inArray(schema.musicQueueItems.videoId, ids))
  // Playlists, their songs and likes go with the members (cascade).
  await db
    .delete(schema.musicActivities)
    .where(inArray(schema.musicActivities.userId, [alice.userId, bob.userId]))
  await db.delete(schema.user).where(like(schema.user.email, `%@${TAG}.test`))
  await db
    .delete(schema.musicTracks)
    .where(inArray(schema.musicTracks.videoId, ids))
})

async function queued(playlistId: string) {
  const rows = await db
    .select({ videoId: schema.musicQueueItems.videoId })
    .from(schema.musicQueueItems)
    .where(
      and(
        eq(schema.musicQueueItems.playlistId, playlistId),
        inArray(schema.musicQueueItems.status, ["playing", "queued"])
      )
    )
    .orderBy(asc(schema.musicQueueItems.sort))
  return rows.map((r) => r.videoId)
}

// The first song queued starts playing at once; take everything out again.
async function unqueue() {
  const items = await db
    .select({ id: schema.musicQueueItems.id })
    .from(schema.musicQueueItems)
    .where(inArray(schema.musicQueueItems.videoId, ids))
  if (items.length)
    await db.delete(schema.musicActivities).where(
      inArray(
        schema.musicActivities.itemId,
        items.map((i) => i.id)
      )
    )
  await db
    .delete(schema.musicQueueItems)
    .where(inArray(schema.musicQueueItems.videoId, ids))
}

test.skipIf(!url)(
  "a private playlist is its owner's alone, even by id",
  async () => {
    const { playlistId } = await run(pl.createPlaylist, alice, {
      title: "讀書專注",
      videoIds: [t0, t1],
    })
    const mine = await run(pl.listPlaylists, alice, {})
    expect(mine.playlists.find((p) => p.id === playlistId)).toMatchObject({
      visibility: "private",
      owner: `${TAG}-alice`,
      count: 2,
    })
    const others = await run(pl.listPlaylists, bob, {})
    expect(others.shared.some((p) => p.id === playlistId)).toBe(false)
    expect(await refused(run(pl.getPlaylistSongs, bob, { playlistId }))).toBe(
      "找不到這個歌單"
    )
    expect(await refused(run(pl.queuePlaylist, bob, { playlistId }))).toBe(
      "找不到這個歌單"
    )
  }
)

test.skipIf(!url)(
  "a public playlist is listed for everyone, queued by anyone, changed by its owner only",
  async () => {
    const { playlistId } = await run(pl.createPlaylist, alice, {
      title: "Lab meeting 前提神",
      videoIds: [t0, t1, t2],
    })
    // Only the owner can share it.
    expect(
      await refused(
        run(pl.setPlaylistVisibility, bob, { playlistId, visibility: "public" })
      )
    ).toBe("找不到這個歌單")
    await run(pl.setPlaylistVisibility, alice, {
      playlistId,
      visibility: "public",
    })
    const { shared } = await run(pl.listPlaylists, bob, {})
    expect(shared.find((p) => p.id === playlistId)).toMatchObject({
      visibility: "public",
      owner: `${TAG}-alice`,
      count: 3,
    })
    // The owner's own public playlist is not listed as someone else's.
    expect(
      (await run(pl.listPlaylists, alice, {})).shared.some(
        (p) => p.id === playlistId
      )
    ).toBe(false)
    const seen = await run(pl.getPlaylistSongs, bob, { playlistId })
    expect(seen.playlist).toMatchObject({
      mine: false,
      owner: `${TAG}-alice`,
      visibility: "public",
    })
    expect(
      (await run(pl.getPlaylistSongs, alice, { playlistId })).playlist.mine
    ).toBe(true)
    // Bob may queue it, and the queue says he did.
    const { added } = await run(pl.queuePlaylist, bob, { playlistId })
    expect(added).toBe(3)
    expect(await queued(playlistId)).toEqual([t0, t1, t2])
    await unqueue()
    // Bob may not change it.
    const owner = "只有建立歌單的人能改它"
    expect(
      await refused(run(pl.addToPlaylist, bob, { playlistId, videoId: t3 }))
    ).toBe(owner)
    expect(
      await refused(
        run(pl.removeFromPlaylist, bob, { playlistId, videoId: t0 })
      )
    ).toBe(owner)
    expect(
      await refused(run(pl.movePlaylistSong, bob, { playlistId, videoId: t2 }))
    ).toBe(owner)
    expect(
      await refused(run(pl.renamePlaylist, bob, { playlistId, title: "x" }))
    ).toBe(owner)
    expect(await refused(run(pl.deletePlaylist, bob, { playlistId }))).toBe(
      owner
    )
    // Private again: gone for Bob.
    await run(pl.setPlaylistVisibility, alice, {
      playlistId,
      visibility: "private",
    })
    expect(await refused(run(pl.queuePlaylist, bob, { playlistId }))).toBe(
      "找不到這個歌單"
    )
  }
)

test.skipIf(!url)("songs move before another or to the end", async () => {
  const { playlistId } = await run(pl.createPlaylist, alice, {
    title: "排序",
    videoIds: [t0, t1, t2, t3],
  })
  await run(pl.movePlaylistSong, alice, { playlistId, videoId: t3, before: t0 })
  expect(await order(alice, playlistId)).toEqual([t3, t0, t1, t2])
  await run(pl.movePlaylistSong, alice, { playlistId, videoId: t3 })
  expect(await order(alice, playlistId)).toEqual([t0, t1, t2, t3])
  await run(pl.movePlaylistSong, alice, { playlistId, videoId: t2, before: t1 })
  expect(await order(alice, playlistId)).toEqual([t0, t2, t1, t3])
  // Moving in front of itself changes nothing.
  await run(pl.movePlaylistSong, alice, { playlistId, videoId: t1, before: t1 })
  expect(await order(alice, playlistId)).toEqual([t0, t2, t1, t3])
  expect(
    await refused(run(pl.movePlaylistSong, alice, { playlistId, videoId: t4 }))
  ).toBe("這首不在歌單裡")
  expect(
    await refused(
      run(pl.movePlaylistSong, alice, { playlistId, videoId: t0, before: t4 })
    )
  ).toBe("要排在前面的那首不在歌單裡")
  // Many moves into one gap still keep a clean order.
  for (let i = 0; i < 60; i++) {
    await run(pl.movePlaylistSong, alice, {
      playlistId,
      videoId: i % 2 ? t1 : t3,
      before: t2,
    })
  }
  const final = await order(alice, playlistId)
  expect(final).toHaveLength(4)
  expect(new Set(final).size).toBe(4)
  expect(final.indexOf(t1)).toBe(final.indexOf(t2) - 1)
})

test.skipIf(!url)("shuffle queues every song once, in some order", async () => {
  const { playlistId } = await run(pl.createPlaylist, alice, {
    title: "隨機",
    videoIds: [t0, t1, t2, t3, t4],
  })
  const orders = new Set<string>()
  for (let i = 0; i < 6; i++) {
    const { added } = await run(pl.queuePlaylist, alice, {
      playlistId,
      shuffle: true,
    })
    expect(added).toBe(5)
    const got = await queued(playlistId)
    expect([...got].sort()).toEqual([...ids].sort())
    orders.add(got.join())
    await unqueue()
  }
  // Six shuffles of five songs all landing in one order is 1 in 120^5.
  expect(orders.size).toBeGreaterThan(1)
  // Without shuffle the order is the playlist's.
  await run(pl.queuePlaylist, alice, { playlistId })
  expect(await queued(playlistId)).toEqual(ids)
  await unqueue()
})

test.skipIf(!url)("a playlist can be made public from the start", async () => {
  const { playlistId } = await run(pl.createPlaylist, alice, {
    title: "一開始就公開",
    visibility: "public",
  })
  const { shared } = await run(pl.listPlaylists, bob, {})
  expect(shared.find((p) => p.id === playlistId)).toMatchObject({
    visibility: "public",
    owner: `${TAG}-alice`,
  })
})
