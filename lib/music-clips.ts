// Clips members upload to play (issue 642): an audio or video file, kept in
// the portal's Nextcloud folder music/<id>/<file>, queued as clip:<id> like
// any song (lib/actions/music-clips.ts keeps the rows). The player on the lab network fetches the file from
// /api/music/player/clip/<id>; a member listening in the browser gets it
// from /api/music/audio. Only the sound plays.
import { execFile } from "node:child_process"
import { promisify } from "node:util"

import { Refusal } from "@/lib/refusal"

const ID =
  /^clip:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/
export const ID_PATTERN = ID.source

/** The longest clip, in seconds. */
export const MAX_SECONDS = 10 * 60
/** Clips one member keeps at a time. */
export const MAX_PER_MEMBER = 20
/** A clip nobody queued for this many days is deleted. */
export const CLIP_DAYS = 30

/** The artist line of every clip. */
export const ARTIST = "上傳的檔案"

/** The row id of a clip:<id>, or null for any other id. */
export function clipOf(videoId: string) {
  return ID.exec(videoId)?.[1] ?? null
}

// What ffprobe calls a container, and how the clip is kept. Nothing else is
// taken: a playlist or a concat list would make ffmpeg open other files.
const FORMATS: Record<string, { ext: string; audio: string; video?: string }> =
  {
    mp3: { ext: "mp3", audio: "audio/mpeg" },
    "mov,mp4,m4a,3gp,3g2,mj2": {
      ext: "mp4",
      audio: "audio/mp4",
      video: "video/mp4",
    },
    "matroska,webm": { ext: "webm", audio: "audio/webm", video: "video/webm" },
    ogg: { ext: "ogg", audio: "audio/ogg" },
    wav: { ext: "wav", audio: "audio/wav" },
    aac: { ext: "aac", audio: "audio/aac" },
    flac: { ext: "flac", audio: "audio/flac" },
  }

export type Probed = { ext: string; type: string; durationS: number }

/** Reads a file's container, streams and length with ffprobe, and refuses
 * anything that is not audio or video with sound, or is too long. */
export async function probe(file: string): Promise<Probed> {
  const { stdout } = await promisify(execFile)(
    "ffprobe",
    [
      "-v",
      "error",
      // Only the file itself: no network, no other files.
      "-protocol_whitelist",
      "file",
      "-show_entries",
      "format=format_name,duration:stream=codec_type",
      "-of",
      "json",
      file,
    ],
    { timeout: 15_000 }
  ).catch(() => ({ stdout: "" }))
  const info = (stdout ? JSON.parse(stdout) : {}) as {
    format?: { format_name?: string; duration?: string }
    streams?: { codec_type?: string }[]
  }
  const format = Object.hasOwn(FORMATS, info.format?.format_name ?? "")
    ? FORMATS[info.format!.format_name!]
    : null
  const kinds = new Set(info.streams?.map((s) => s.codec_type))
  if (!format || !kinds.has("audio"))
    throw new Refusal("只能上傳有聲音的音檔或影片")
  const seconds = Number(info.format?.duration)
  if (!(seconds > 0)) throw new Refusal("讀不出這個檔案的長度")
  if (seconds > MAX_SECONDS)
    throw new Refusal(`檔案超過 ${MAX_SECONDS / 60} 分鐘`)
  return {
    ext: format.ext,
    type: kinds.has("video") && format.video ? format.video : format.audio,
    durationS: Math.max(1, Math.round(seconds)),
  }
}
