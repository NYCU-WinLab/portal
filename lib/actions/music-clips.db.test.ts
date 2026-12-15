import { afterAll, beforeAll, expect, mock, test } from "bun:test"
import { execFileSync } from "node:child_process"
import { randomBytes } from "node:crypto"
import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

// Uploaded clips (issue 642) against a real, migrated Postgres named by
// MUSIC_TEST_DATABASE_URL; skipped without one. Nextcloud is an in-memory
// folder. Files are made with ffmpeg, as the server checks them with ffprobe;
// skipped where ffmpeg is not installed.
const url = Bun.which("ffprobe") ? process.env.MUSIC_TEST_DATABASE_URL : ""
if (url) process.env.DATABASE_URL = url

const TAG = `clip${randomBytes(3).toString("hex")}`
const stored = new Map<string, Map<string, Uint8Array>>()
const dir = mkdtempSync(join(tmpdir(), `${TAG}-`))

if (url) {
  const nextcloud = await import("@/lib/gallery/nextcloud")
  mock.module("@/lib/gallery/nextcloud", () => ({
    ...nextcloud,
    musicClipFiles: {
      put: async (id: string, files: { name: string; body: Uint8Array }[]) => {
        stored.set(id, new Map(files.map((f) => [f.name, f.body])))
      },
      get: async (id: string, file: string) => {
        const body = stored.get(id)?.get(file)
        return body ? new Response(body as BodyInit) : null
      },
      exists: async (id: string) => stored.has(id),
      remove: async (id: string) => {
        stored.delete(id)
      },
    },
  }))
}

const { db } = await import("@/lib/db")
const { eq, sql } = await import("drizzle-orm")
const schema = await import("@/lib/db/schema")
const { Refusal, runAction } = await import("@/lib/actions/define")
const clips = await import("@/lib/actions/music-clips")
const music = await import("@/lib/actions/music")

const actor = { userId: "", via: "mcp" as const }
const run = <O>(action: unknown, input: unknown) =>
  runAction(action as never, actor, input) as Promise<O>
type Uploaded = {
  track: { videoId: string; title: string; durationS: number }
}

/** A real media file of the given kind, base64. */
function media(name: string, args: string[]) {
  const file = join(dir, name)
  execFileSync("ffmpeg", ["-v", "error", "-y", ...args, file])
  return readFileSync(file).toString("base64")
}
const tone = (seconds: number) => [
  "-f",
  "lavfi",
  "-i",
  `sine=frequency=440:duration=${seconds}`,
]

beforeAll(async () => {
  if (!url) return
  const id = crypto.randomUUID()
  await db.insert(schema.user).values({
    id,
    name: TAG,
    email: `${TAG}@example.invalid`,
    emailVerified: false,
  } as never)
  actor.userId = id
})

afterAll(async () => {
  rmSync(dir, { recursive: true, force: true })
  if (!url) return
  await db.execute(
    sql`delete from music_tracks where video_id in (select 'clip:' || id from music_clips where owner_id = ${actor.userId})`
  )
  await db.delete(schema.user).where(eq(schema.user.id, actor.userId))
})

test.skipIf(!url)(
  "a video with sound uploads and queues by its id",
  async () => {
    const base64 = media("a.mp4", [
      ...tone(3),
      "-f",
      "lavfi",
      "-i",
      "color=c=black:s=64x64:d=3",
      "-shortest",
    ])
    const { track } = await run<Uploaded>(clips.uploadMusicClip, {
      name: "folder/小波的片段.mp4",
      base64,
    })
    expect(track.videoId).toMatch(/^clip:[0-9a-f-]{36}$/)
    expect(track.title).toBe("小波的片段")
    expect(track.durationS).toBe(3)
    const id = track.videoId.slice(5)
    expect([...stored.get(id)!.keys()]).toEqual(["clip.mp4"])
    const [row] = await db
      .select()
      .from(schema.musicClips)
      .where(eq(schema.musicClips.id, id))
    expect(row.type).toBe("video/mp4")

    const file = await clips.clipFile(track.videoId)
    expect(file?.type).toBe("video/mp4")

    // add_song resolves it without touching the queue here: trackOf only.
    const found = await music.trackOf(track.videoId)
    expect(found.title).toBe("小波的片段")
  }
)

test.skipIf(!url)("refuses what is not sound, or too long", async () => {
  const refused = async (name: string, base64: string) => {
    const error = await run(clips.uploadMusicClip, { name, base64 }).then(
      () => null,
      (e: unknown) => e
    )
    expect(error).toBeInstanceOf(Refusal)
    return (error as Error).message
  }
  expect(
    await refused("x.mp3", Buffer.from("not a song").toString("base64"))
  ).toContain("有聲音")
  const silent = media("v.mp4", [
    "-f",
    "lavfi",
    "-i",
    "color=c=black:s=64x64:d=1",
  ])
  expect(await refused("v.mp4", silent)).toContain("有聲音")
  // A playlist would make ffmpeg open other addresses.
  const playlist = Buffer.from(
    "#EXTM3U\n#EXTINF:1,\nhttp://127.0.0.1/a.mp3\n"
  ).toString("base64")
  expect(await refused("a.m3u8", playlist)).toContain("有聲音")
  const long = media("long.mp3", [
    ...tone(601),
    "-ac",
    "1",
    "-ar",
    "8000",
    "-b:a",
    "8k",
  ])
  expect(await refused("long.mp3", long)).toContain("10 分鐘")
})

test.skipIf(!url)(
  "an expired clip is refused and its file is gone",
  async () => {
    const { track } = await run<Uploaded>(clips.uploadMusicClip, {
      name: "old.mp3",
      base64: media("old.mp3", tone(1)),
    })
    const id = track.videoId.slice(5)
    await db
      .update(schema.musicClips)
      .set({ usedAt: new Date(Date.now() - 31 * 86400_000) })
      .where(eq(schema.musicClips.id, id))
    expect(await clips.clipFile(track.videoId)).toBeNull()
    const error = await music.trackOf(track.videoId).then(
      () => null,
      (e: unknown) => e
    )
    expect(error).toBeInstanceOf(Refusal)

    // The next upload sweeps it.
    await run(clips.uploadMusicClip, {
      name: "new.mp3",
      base64: media("new.mp3", tone(1)),
    })
    await Bun.sleep(200)
    expect(stored.has(id)).toBe(false)
    const rows = await db
      .select()
      .from(schema.musicClips)
      .where(eq(schema.musicClips.id, id))
    expect(rows).toHaveLength(0)
  }
)
