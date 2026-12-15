// Clips members upload to play (issue 642): the rows behind clip:<id> and
// the two ways a file arrives (MCP base64, or the page's stream to
// /api/music/upload). lib/music-clips.ts checks the file itself.
import { randomUUID } from "node:crypto"
import { rm, writeFile, readFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"

import { and, count, eq, gt, inArray, lte, sql } from "drizzle-orm"
import { z } from "zod"

import { type Actor, defineAction, Refusal } from "@/lib/actions/define"
import { db } from "@/lib/db"
import { musicClips, musicTracks } from "@/lib/db/schema"
import { musicClipFiles } from "@/lib/gallery/nextcloud"
import {
  ARTIST,
  CLIP_DAYS,
  clipOf,
  MAX_PER_MEMBER,
  MAX_SECONDS,
  probe,
} from "@/lib/music-clips"
import type { Track } from "@/lib/youtube"

/** The most a page may upload, as for chat files. */
export const MAX_CLIP_BYTES = 25 * 1024 * 1024
/** The most one MCP call may carry, as base64. */
const MAX_CLIP_MCP_BYTES = 10 * 1024 * 1024

/** Where /api/music/upload streams a file before receive_music_upload. */
export const clipUploadDir = join(tmpdir(), "music-uploads")

const expiry = () => sql`now() - make_interval(days => ${CLIP_DAYS})`
const fresh = () => gt(musicClips.usedAt, expiry())

/** The clip's song details; a use keeps it from expiring. */
export async function getClipTrack(videoId: string): Promise<Track> {
  const id = clipOf(videoId)
  const [row] = id
    ? await db
        .update(musicClips)
        .set({ usedAt: new Date() })
        .where(and(eq(musicClips.id, id), fresh()))
        .returning()
    : []
  if (!row) throw new Refusal("這個檔案已經刪除，請重新上傳")
  const [named] = await db
    .select({ title: musicTracks.title })
    .from(musicTracks)
    .where(eq(musicTracks.videoId, videoId))
  return {
    videoId,
    title: named?.title ?? ARTIST,
    artist: ARTIST,
    durationS: row.durationS,
    thumbnail: null,
  }
}

/** The clip's file as a fetch response (Range passes through), or null.
 * Callers check who may have it: the player, or a member whose queue holds
 * it. */
export async function clipFile(videoId: string, range?: string | null) {
  const id = clipOf(videoId)
  if (!id) return null
  const [row] = await db
    .select()
    .from(musicClips)
    .where(and(eq(musicClips.id, id), fresh()))
  if (!row) return null
  const response = await musicClipFiles.get(id, row.file, range)
  return response && { response, type: row.type, size: row.size }
}

/** Deletes clips nobody queued for CLIP_DAYS: the file and its row. Their
 * music_tracks rows stay, so history still names them. */
async function sweep() {
  const old = await db
    .select({ id: musicClips.id })
    .from(musicClips)
    .where(lte(musicClips.usedAt, expiry()))
    .limit(50)
  for (const { id } of old) await musicClipFiles.remove(id)
  if (old.length)
    await db.delete(musicClips).where(
      inArray(
        musicClips.id,
        old.map((o) => o.id)
      )
    )
}

/** A title from a file name: no folder, no extension, no control marks. */
function titleOf(name: string) {
  const base = name.split(/[\\/]/).pop() ?? ""
  const stem = base.includes(".") ? base.slice(0, base.lastIndexOf(".")) : base
  const clean = stem.replace(/[\u0000-\u001f\u007f]/g, " ").trim()
  return clean.slice(0, 200) || ARTIST
}

/** Checks the file on disk, stores it and returns its track. */
async function store(actor: Actor, name: string, file: string) {
  const [{ held }] = await db
    .select({ held: count() })
    .from(musicClips)
    .where(and(eq(musicClips.ownerId, actor.userId), fresh()))
  if (held >= MAX_PER_MEMBER)
    throw new Refusal(
      `每人最多留 ${MAX_PER_MEMBER} 個上傳的檔案，${CLIP_DAYS} 天沒人點的會自動刪除`
    )
  const probed = await probe(file)
  const data = await readFile(file)
  const id = randomUUID()
  const stored = `clip.${probed.ext}`
  await musicClipFiles.put(id, [
    { name: stored, body: new Uint8Array(data), type: probed.type },
  ])
  const track: Track = {
    videoId: `clip:${id}`,
    title: titleOf(name),
    artist: ARTIST,
    durationS: probed.durationS,
    thumbnail: null,
  }
  try {
    await db.transaction(async (tx) => {
      await tx.insert(musicClips).values({
        id,
        ownerId: actor.userId,
        file: stored,
        type: probed.type,
        size: data.length,
        durationS: probed.durationS,
      })
      await tx.insert(musicTracks).values(track)
    })
  } catch (error) {
    await musicClipFiles.remove(id)
    throw error
  }
  void sweep().catch(() => {})
  return { track }
}

const fileName = z.string().trim().min(1, "要有檔名").max(500)
const limits = `audio or video with sound (MP3, M4A/AAC, Ogg/Opus, WAV, FLAC, MP4/MOV, WebM), known by its bytes, up to ${MAX_SECONDS / 60} minutes; a member keeps at most ${MAX_PER_MEMBER} clips, and one nobody queued for ${CLIP_DAYS} days is deleted`

export const uploadMusicClip = defineAction({
  name: "upload_music_clip",
  title: "上傳音檔",
  description: `Uploads one file (base64, up to ${MAX_CLIP_MCP_BYTES / 1024 / 1024} MB) to play in the lab: ${limits}. Only its sound plays. The title is the file name. Returns the track; queue it with add_song and its video_id (clip:<id>).`,
  kind: "mutation",
  additive: true,
  // Nobody sees it until it is queued.
  quiet: true,
  input: z.object({ name: fileName, base64: z.base64("檔案要是 base64") }),
  run: async (actor, input) => {
    const data = Buffer.from(input.base64, "base64")
    if (data.length > MAX_CLIP_MCP_BYTES)
      throw new Refusal(
        `檔案超過 ${MAX_CLIP_MCP_BYTES / 1024 / 1024} MB，請在網頁上傳`
      )
    const file = join(tmpdir(), `music-clip-${randomUUID()}`)
    await writeFile(file, data)
    try {
      return await store(actor, input.name, file)
    } finally {
      await rm(file, { force: true })
    }
  },
})

export const receiveMusicUpload = defineAction({
  name: "receive_music_upload",
  title: "上傳音檔",
  description:
    "Stores one file the browser streamed to /api/music/upload, as upload_music_clip does.",
  kind: "mutation",
  additive: true,
  quiet: true,
  mcpExcludedBecause:
    "the file arrives as a server-side temp file from /api/music/upload, which an MCP client cannot supply; agents use upload_music_clip",
  input: z.object({ name: fileName, file: z.string() }),
  run: async (actor, input) => {
    // Only files the upload route wrote may be read.
    const file = resolve(input.file)
    if (!file.startsWith(`${clipUploadDir}/`))
      throw new Error("Bad upload path")
    try {
      return await store(actor, input.name, file)
    } finally {
      await rm(file, { force: true })
    }
  },
})
