import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test"
import { randomBytes } from "node:crypto"

// The bar's controls (issue 846) against a real, migrated Postgres named by
// MUSIC_TEST_DATABASE_URL; skipped without one. It empties the queue.
const url = process.env.MUSIC_TEST_DATABASE_URL
if (url) process.env.DATABASE_URL = url

const { db } = await import("@/lib/db")
const { eq, inArray } = await import("drizzle-orm")
const schema = await import("@/lib/db/schema")
const { runAction } = await import("@/lib/actions/define")
const music = await import("@/lib/actions/music")

const TAG = `ctl${randomBytes(3).toString("hex")}`
const songs = [1, 2, 3, 4].map((n) => `${TAG}-${n}`)
const actor = { userId: "", via: "web" as const }
const run = <O>(action: unknown, input: unknown) =>
  runAction(action as never, actor, input) as Promise<O>
type Now = Awaited<ReturnType<typeof music.nowPlaying.run>>
const now = () => run<Now>(music.nowPlaying, {})
const kinds = async () =>
  (await db.select().from(schema.musicActivities)).map((row) => row.kind)

const clear = async () => {
  await db.delete(schema.musicActivities)
  await db.delete(schema.musicQueueItems)
}

beforeAll(async () => {
  if (!url) return
  actor.userId = crypto.randomUUID()
  await db.insert(schema.user).values({
    id: actor.userId,
    name: TAG,
    email: `${TAG}@example.invalid`,
    emailVerified: false,
  } as never)
  await db.insert(schema.musicTracks).values(
    songs.map((videoId) => ({
      videoId,
      title: videoId,
      artist: TAG,
      durationS: 300,
    })) as never
  )
})

beforeEach(async () => {
  if (!url) return
  await clear()
  const player = {
    paused: false,
    autoplay: false,
    volume: 40,
    state: "playing" as const,
    positionS: 100,
    positionAt: new Date(Date.now() - 20_000),
  }
  await db
    .insert(schema.musicPlayer)
    .values({ id: 1, ...player } as never)
    .onConflictDoUpdate({ target: schema.musicPlayer.id, set: player as never })
  await db.insert(schema.musicQueueItems).values(
    songs.map((videoId, i) => ({
      videoId,
      status: i ? "queued" : "playing",
      addedBy: actor.userId,
      addedAs: "queue",
      sort: i,
    })) as never
  )
})

afterAll(async () => {
  if (!url) return
  await clear()
  await db
    .delete(schema.musicTracks)
    .where(inArray(schema.musicTracks.videoId, songs))
  await db.delete(schema.user).where(eq(schema.user.id, actor.userId))
})

test.skipIf(!url)("a control answers with the version it made", async () => {
  const before = await now()
  const { version } = await run<{ version: number }>(music.setVolume, {
    volume: 55,
  })
  const after = await now()
  expect(version).toBeGreaterThan(before.version)
  expect(after.version).toBe(version)
  expect(after.volume).toBe(55)
})

test.skipIf(!url)(
  "skip with a count passes that many songs, and previous steps back in order",
  async () => {
    const { current } = await now()
    await run(music.skipSong, { itemId: current!.id, count: 3 })
    expect((await now()).current?.track.videoId).toBe(songs[3])
    await run(music.previousSong, {})
    expect((await now()).current?.track.videoId).toBe(songs[2])
    await run(music.previousSong, {})
    expect((await now()).current?.track.videoId).toBe(songs[1])
  }
)

test.skipIf(!url)("a late skip passes nothing else", async () => {
  const { current } = await now()
  await run(music.skipSong, { itemId: current!.id })
  await expect(
    run(music.skipSong, { itemId: current!.id, count: 2 })
  ).rejects.toThrow("這首已經播完了")
  expect((await now()).current?.track.videoId).toBe(songs[1])
})

test.skipIf(!url)("pausing keeps the place it was at", async () => {
  await run(music.setPaused, { paused: true })
  const { positionS } = await now()
  expect(positionS).toBeGreaterThan(119)
  expect(positionS).toBeLessThan(125)
})

test.skipIf(!url)("a drag of the volume is one line of activity", async () => {
  for (const volume of [45, 50, 60]) await run(music.setVolume, { volume })
  expect(await kinds()).toEqual(["volume"])
  await run(music.setPaused, { paused: true })
  await run(music.setVolume, { volume: 20 })
  expect((await kinds()).sort()).toEqual(["pause", "volume", "volume"])
})
