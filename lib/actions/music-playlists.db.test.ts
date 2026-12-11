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
const { and, eq, inArray, like, sql } = await import("drizzle-orm")
const schema = await import("@/lib/db/schema")
const { Refusal, runAction } = await import("@/lib/actions/define")
const music = await import("@/lib/actions/music")

type Actor = { userId: string; via: "web" }
let alice: Actor
let bob: Actor
let carol: Actor
// Eleven-character ids, the shape of a YouTube video id, unique to this run.
const ids = Array.from({ length: 8 }, (_, i) =>
  `${TAG.slice(-6)}x${i}`.padEnd(11, "z")
)
const [t0, t1, t2, t3, t4, t5, t6, t7] = ids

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
  const { songs } = await run(music.getMusicPlaylist, actor, { playlistId })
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
  carol = await member(`${TAG}-carol`)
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
    .where(
      inArray(schema.musicActivities.userId, [
        alice.userId,
        bob.userId,
        carol.userId,
      ])
    )
  await db.delete(schema.user).where(like(schema.user.email, `%@${TAG}.test`))
  await db
    .delete(schema.musicTracks)
    .where(inArray(schema.musicTracks.videoId, ids))
})

test.skipIf(!url)(
  "a private playlist is the owner's alone, even by id",
  async () => {
    const { playlistId } = await run(music.createMusicPlaylist, alice, {
      name: "  讀書專注  ",
    })
    const mine = await run(music.listMusicPlaylists, alice, { scope: "mine" })
    const made = mine.playlists.find((p) => p.id === playlistId)
    expect(made).toMatchObject({
      name: "讀書專注",
      visibility: "private",
      count: 0,
    })
    const shared = await run(music.listMusicPlaylists, bob, {
      scope: "public",
    })
    expect(shared.playlists.some((p) => p.id === playlistId)).toBe(false)
    // Reads as missing, the same as an id that never existed.
    expect(
      await refused(run(music.getMusicPlaylist, bob, { playlistId }))
    ).toBe("找不到這份歌單")
    expect(
      await refused(
        run(music.getMusicPlaylist, bob, {
          playlistId: "00000000-0000-4000-8000-000000000000",
        })
      )
    ).toBe("找不到這份歌單")
    await refused(run(music.queueMusicPlaylist, bob, { playlistId }))
  }
)

test.skipIf(!url)("only the owner adds, and a song is in once", async () => {
  const { playlistId } = await run(music.createMusicPlaylist, alice, {
    name: "加歌",
    visibility: "public",
  })
  for (const videoId of [t0, t1, t2])
    expect(
      await run(music.addToMusicPlaylist, alice, { playlistId, videoId })
    ).toEqual({ added: true })
  expect(
    await run(music.addToMusicPlaylist, alice, { playlistId, videoId: t0 })
  ).toEqual({ added: false })
  expect(await order(alice, playlistId)).toEqual([t0, t1, t2])
  // Public lets Bob see it, never change it.
  expect(await order(bob, playlistId)).toEqual([t0, t1, t2])
  await refused(run(music.addToMusicPlaylist, bob, { playlistId, videoId: t3 }))
  await refused(
    run(music.removeFromMusicPlaylist, bob, { playlistId, videoId: t0 })
  )
  await refused(
    run(music.moveInMusicPlaylist, bob, { playlistId, videoId: t2 })
  )
  await refused(
    run(music.updateMusicPlaylist, bob, { playlistId, name: "搶走" })
  )
  await refused(run(music.deleteMusicPlaylist, bob, { playlistId }))
  expect(await order(alice, playlistId)).toEqual([t0, t1, t2])
})

test.skipIf(!url)("moves keep the order, past many halvings", async () => {
  const { playlistId } = await run(music.createMusicPlaylist, alice, {
    name: "順序",
  })
  for (const videoId of [t0, t1, t2, t3])
    await run(music.addToMusicPlaylist, alice, { playlistId, videoId })
  await run(music.moveInMusicPlaylist, alice, {
    playlistId,
    videoId: t3,
    before: t0,
  })
  expect(await order(alice, playlistId)).toEqual([t3, t0, t1, t2])
  await run(music.moveInMusicPlaylist, alice, { playlistId, videoId: t3 })
  expect(await order(alice, playlistId)).toEqual([t0, t1, t2, t3])
  // Down one: before the song two after it.
  await run(music.moveInMusicPlaylist, alice, {
    playlistId,
    videoId: t0,
    before: t2,
  })
  expect(await order(alice, playlistId)).toEqual([t1, t0, t2, t3])
  // Each move lands between t1 and the song just moved, halving the gap
  // until the action numbers the list again.
  let [x, y] = [t2, t0]
  for (let i = 0; i < 40; i++) {
    await run(music.moveInMusicPlaylist, alice, {
      playlistId,
      videoId: x,
      before: y,
    })
    expect(await order(alice, playlistId)).toEqual([t1, x, y, t3])
    ;[x, y] = [y, x]
  }
  const sorts = (
    await db
      .select({ sort: schema.musicPlaylistSongs.sort })
      .from(schema.musicPlaylistSongs)
      .where(eq(schema.musicPlaylistSongs.playlistId, playlistId))
  )
    .map((row) => row.sort)
    .sort((a, b) => a - b)
  // 40 halvings would leave a gap near 1e-12; numbering again keeps every
  // gap at least half the threshold.
  for (let i = 1; i < sorts.length; i++)
    expect(sorts[i] - sorts[i - 1]).toBeGreaterThan(4e-7)
  await refused(
    run(music.moveInMusicPlaylist, alice, {
      playlistId,
      videoId: t4,
    })
  )
  await refused(
    run(music.moveInMusicPlaylist, alice, {
      playlistId,
      videoId: t1,
      before: t4,
    })
  )
})

test.skipIf(!url)("remove is idempotent", async () => {
  const { playlistId } = await run(music.createMusicPlaylist, alice, {
    name: "移除",
  })
  await run(music.addToMusicPlaylist, alice, { playlistId, videoId: t0 })
  expect(
    await run(music.removeFromMusicPlaylist, alice, {
      playlistId,
      videoId: t0,
    })
  ).toEqual({ removed: true })
  expect(
    await run(music.removeFromMusicPlaylist, alice, {
      playlistId,
      videoId: t0,
    })
  ).toEqual({ removed: false })
  expect(await order(alice, playlistId)).toEqual([])
})

test.skipIf(!url)("from liked keeps the newest like first", async () => {
  for (const videoId of [t4, t5, t6]) {
    await run(music.likeSong, carol, { videoId })
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  const { playlistId, count } = await run(music.createMusicPlaylist, carol, {
    name: "愛心",
    fromLiked: true,
  })
  expect(count).toBe(3)
  expect(await order(carol, playlistId)).toEqual([t6, t5, t4])
})

test.skipIf(!url)(
  "public: listed with its owner, queued by others without repeats",
  async () => {
    const { playlistId } = await run(music.createMusicPlaylist, alice, {
      name: "週五",
    })
    for (const videoId of [t5, t6, t7])
      await run(music.addToMusicPlaylist, alice, { playlistId, videoId })
    await refused(run(music.queueMusicPlaylist, bob, { playlistId }))
    await run(music.updateMusicPlaylist, alice, {
      playlistId,
      visibility: "public",
    })
    const shared = await run(music.listMusicPlaylists, bob, {
      scope: "public",
    })
    expect(shared.playlists.find((p) => p.id === playlistId)).toMatchObject({
      name: "週五",
      owner: `${TAG}-alice`,
      count: 3,
    })
    const got = await run(music.getMusicPlaylist, bob, { playlistId })
    expect(got.playlist.mine).toBe(false)

    expect(
      await run(music.queueMusicPlaylist, bob, { playlistId, shuffle: true })
    ).toEqual({ added: 3, total: 3 })
    const items = await db
      .select()
      .from(schema.musicQueueItems)
      .where(
        and(
          inArray(schema.musicQueueItems.videoId, [t5, t6, t7]),
          inArray(schema.musicQueueItems.status, ["queued", "playing"])
        )
      )
    expect(items).toHaveLength(3)
    for (const item of items) {
      expect(item.addedBy).toBe(bob.userId)
      expect(item.playlistId).toBe(`portal:${playlistId}`)
    }
    // Already waiting or playing: none added twice.
    expect(await run(music.queueMusicPlaylist, alice, { playlistId })).toEqual({
      added: 0,
      total: 3,
    })
    // The feed counts the songs and never carries the member's name for it.
    const [entry] = await db
      .select()
      .from(schema.musicActivities)
      .where(
        and(
          eq(schema.musicActivities.userId, bob.userId),
          eq(schema.musicActivities.kind, "playlist")
        )
      )
    expect(entry.detail).toEqual({ count: 3 })
    // Shown in the queue as someone's playlist.
    const queue = await run(music.listQueue, bob, {})
    const fromIt = queue.items.filter((i) =>
      [t5, t6, t7].includes(i.track.videoId)
    )
    expect(fromIt.every((i) => i.fromPlaylist)).toBe(true)
  }
)

test.skipIf(!url)(
  "deleting keeps what was queued; an empty one is not queued",
  async () => {
    const { playlistId } = await run(music.createMusicPlaylist, alice, {
      name: "刪除",
    })
    expect(
      await refused(run(music.queueMusicPlaylist, alice, { playlistId }))
    ).toBe("這份歌單是空的")
    await run(music.deleteMusicPlaylist, alice, { playlistId })
    await refused(run(music.getMusicPlaylist, alice, { playlistId }))
    const rows = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.musicPlaylists)
      .where(eq(schema.musicPlaylists.id, playlistId))
    expect(rows[0].n).toBe(0)
  }
)

test.skipIf(!url)("names are checked and the caps hold", async () => {
  await expect(
    run(music.createMusicPlaylist, carol, { name: "   " })
  ).rejects.toThrow("輸入歌單名稱")
  await expect(
    run(music.createMusicPlaylist, carol, { name: "x".repeat(61) })
  ).rejects.toThrow("歌單名稱最多 60 字")
  await refused(
    run(music.updateMusicPlaylist, carol, {
      playlistId: "00000000-0000-4000-8000-000000000000",
      name: "x",
    })
  )

  // Carol has one (from liked); fill her up to 50 at once.
  const made = await Promise.allSettled(
    Array.from({ length: 52 }, (_, i) =>
      run(music.createMusicPlaylist, carol, { name: `上限 ${i}` })
    )
  )
  const [{ n }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.musicPlaylists)
    .where(eq(schema.musicPlaylists.ownerId, carol.userId))
  expect(n).toBe(50)
  expect(made.filter((r) => r.status === "rejected")).toHaveLength(3)

  // 500 songs in one playlist: the next is refused.
  const [full] = await db
    .select({ id: schema.musicPlaylists.id })
    .from(schema.musicPlaylists)
    .where(eq(schema.musicPlaylists.ownerId, carol.userId))
    .limit(1)
  const filler = Array.from(
    { length: 500 },
    (_, i) => `${TAG.slice(-4)}f${String(i).padStart(6, "0")}`
  )
  await db
    .insert(schema.musicTracks)
    .values(filler.map((videoId) => ({ videoId, title: TAG, artist: "" })))
  await db
    .delete(schema.musicPlaylistSongs)
    .where(eq(schema.musicPlaylistSongs.playlistId, full.id))
  await db.insert(schema.musicPlaylistSongs).values(
    filler.map((videoId, i) => ({
      playlistId: full.id,
      videoId,
      sort: i + 1,
    }))
  )
  expect(
    await refused(
      run(music.addToMusicPlaylist, carol, {
        playlistId: full.id,
        videoId: t0,
      })
    )
  ).toBe("一份歌單最多 500 首")
  await db
    .delete(schema.musicPlaylistSongs)
    .where(eq(schema.musicPlaylistSongs.playlistId, full.id))
  await db
    .delete(schema.musicTracks)
    .where(inArray(schema.musicTracks.videoId, filler))
})
