// Turns a file into what the meme area keeps (issue 704). A picture becomes
// full.webp, an animated GIF or WebP stays animated, and a video becomes a
// small silent clip.mp4 that chat plays like a GIF. thumb.webp is the
// picker's tile for all three. Never touches the database; actions call it.
import { spawn } from "node:child_process"
import { mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import sharp from "sharp"

import { sniffImage } from "@/lib/chat/attachment-media"
import { Refusal } from "@/lib/refusal"

export const MAX_MEME_BYTES = 10 * 1024 * 1024
export const MAX_MEME_SECONDS = 30
/** Wide enough for a chat bubble at 2x, small enough to load at once. */
const FULL_SIDE = 720
const THUMB_SIDE = 320

export type MemeFile = { name: string; type: string; body: Uint8Array }

export type ProcessedMeme = {
  mediaType: "image" | "video"
  width: number
  height: number
  durationSeconds: number | null
  bytes: number
  files: MemeFile[]
}

/** The stored file each variant is read from. */
export const memeFileOf = (
  mediaType: string,
  variant: "thumb" | "full"
): { name: string; type: string } =>
  variant === "thumb"
    ? { name: "thumb.webp", type: "image/webp" }
    : mediaType === "video"
      ? { name: "clip.mp4", type: "video/mp4" }
      : { name: "full.webp", type: "image/webp" }

const webp = (input: Buffer, side: number, animated: boolean) =>
  sharp(input, { animated, limitInputPixels: 100_000_000 })
    .rotate()
    .resize({
      width: side,
      height: side,
      fit: "inside",
      withoutEnlargement: true,
    })
    .webp({ quality: 80 })
    .toBuffer({ resolveWithObject: true })

async function picture(input: Buffer, heic: boolean): Promise<ProcessedMeme> {
  let source = input
  if (heic) {
    // sharp's prebuilt libvips reads no HEVC, so HEIC goes through libheif.
    const { default: convert } = await import("heic-convert")
    source = Buffer.from(
      await convert({ buffer: input, format: "JPEG", quality: 0.92 })
    )
  }
  const meta = await sharp(source, { animated: true }).metadata()
  const animated = (meta.pages ?? 1) > 1
  const [full, thumb] = await Promise.all([
    webp(source, FULL_SIDE, animated),
    webp(source, THUMB_SIDE, animated),
  ])
  // An animation's height is every frame stacked; one frame is pageHeight.
  const height = animated
    ? (full.info.pageHeight ?? full.info.height)
    : full.info.height
  return {
    mediaType: "image",
    width: full.info.width,
    height,
    durationSeconds: null,
    bytes: full.data.byteLength,
    files: [
      {
        name: "full.webp",
        type: "image/webp",
        body: new Uint8Array(full.data),
      },
      {
        name: "thumb.webp",
        type: "image/webp",
        body: new Uint8Array(thumb.data),
      },
    ],
  }
}

function run(command: string, args: string[]) {
  return new Promise<string>((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"] })
    let out = ""
    let err = ""
    child.stdout.on("data", (chunk) => (out += chunk))
    child.stderr.on("data", (chunk) => (err = (err + chunk).slice(-2000)))
    child.on("error", reject)
    child.on("close", (code) =>
      code === 0 ? resolve(out) : reject(new Error(`${command}: ${err}`))
    )
  })
}

async function clip(input: Buffer): Promise<ProcessedMeme> {
  const dir = join(tmpdir(), "gallery-memes", crypto.randomUUID())
  await mkdir(dir, { recursive: true })
  const source = join(dir, "source")
  const mp4 = join(dir, "clip.mp4")
  const poster = join(dir, "poster.png")
  try {
    await writeFile(source, input)
    const probe = JSON.parse(
      await run("ffprobe", [
        "-v",
        "error",
        "-print_format",
        "json",
        "-show_format",
        "-show_streams",
        "-select_streams",
        "v:0",
        source,
      ]).catch(() => {
        throw new Refusal("只收圖片、GIF 和短片")
      })
    ) as {
      format?: { duration?: string }
      streams?: { codec_type?: string }[]
    }
    if (!probe.streams?.some((s) => s.codec_type === "video"))
      throw new Refusal("只收圖片、GIF 和短片")
    const duration = Number(probe.format?.duration ?? 0)
    if (!(duration > 0)) throw new Refusal("讀不到影片長度")
    if (duration > MAX_MEME_SECONDS + 0.5)
      throw new Refusal(`短片最長 ${MAX_MEME_SECONDS} 秒`)
    // Silent (-an): chat plays it muted, like a GIF.
    await run("ffmpeg", [
      "-v",
      "error",
      "-y",
      "-i",
      source,
      "-an",
      "-vf",
      `scale='min(${FULL_SIDE},iw)':-2,fps=30`,
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      "27",
      "-pix_fmt",
      "yuv420p",
      "-movflags",
      "+faststart",
      mp4,
    ])
    await run("ffmpeg", [
      "-v",
      "error",
      "-y",
      "-i",
      mp4,
      "-frames:v",
      "1",
      poster,
    ])
    const [video, still] = await Promise.all([readFile(mp4), readFile(poster)])
    const [thumb, size] = await Promise.all([
      webp(still, THUMB_SIDE, false),
      sharp(still).metadata(),
    ])
    return {
      mediaType: "video",
      width: size.width ?? 0,
      height: size.height ?? 0,
      durationSeconds: duration,
      bytes: video.byteLength,
      files: [
        { name: "clip.mp4", type: "video/mp4", body: new Uint8Array(video) },
        {
          name: "thumb.webp",
          type: "image/webp",
          body: new Uint8Array(thumb.data),
        },
      ],
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** A picture, an animated GIF or WebP, or a video of up to
 * MAX_MEME_SECONDS, known by its bytes. */
export async function processMeme(input: Buffer): Promise<ProcessedMeme> {
  if (input.byteLength > MAX_MEME_BYTES)
    throw new Refusal(`檔案超過 ${MAX_MEME_BYTES / 1024 / 1024} MB`)
  const image = sniffImage(input)
  if (image) return picture(input, image === "heic")
  return clip(input)
}
