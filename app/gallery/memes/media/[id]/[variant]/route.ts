import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { runAction } from "@/lib/actions/define"
import { getMemeFile } from "@/lib/actions/gallery-memes"
import { getSession } from "@/lib/auth/session"
import { memeFileOf } from "@/lib/gallery/meme-media"
import { memeFiles } from "@/lib/gallery/nextcloud"

// The meme area's files, for members only (issue 704): /gallery/memes/media/
// <id>/thumb or /full (the picture, or the clip). They never change once
// stored and are small, so the server keeps a copy after the first read and
// answers Range itself: Safari plays a clip only from a server that does.
const cacheDir =
  process.env.GALLERY_CACHE_DIR || join(tmpdir(), "gallery-cache")
const forever = "private, max-age=31536000, immutable"

async function cachedFile(id: string, name: string) {
  const cached = join(cacheDir, `meme-${id}-${name}`)
  const hit = await readFile(cached).catch(() => null)
  if (hit) return hit
  const response = await memeFiles.get(id, name)
  if (!response) return null
  const body = Buffer.from(await response.arrayBuffer())
  await mkdir(cacheDir, { recursive: true })
  // Written aside, then renamed: a reader never sees half a file.
  const part = `${cached}.${crypto.randomUUID()}`
  await writeFile(part, body)
    .then(() => rename(part, cached))
    .catch(() => rm(part, { force: true }))
  return body
}

export async function GET(
  request: Request,
  { params }: RouteContext<"/gallery/memes/media/[id]/[variant]">
) {
  const { id, variant } = await params
  if (
    (variant !== "thumb" && variant !== "full") ||
    !/^[0-9a-f-]{36}$/.test(id)
  )
    return new Response("Not found", { status: 404 })
  const session = await getSession()
  if (!session) return new Response("Sign in first", { status: 401 })
  // Looked up before the cache: a removed meme is never served from a copy.
  const meme = await runAction(
    getMemeFile,
    { userId: session.user.id, via: "web" },
    { id }
  )
  if (!meme) return new Response("Not found", { status: 404 })
  const file = memeFileOf(meme.mediaType, variant)
  const body = await cachedFile(id, file.name)
  if (!body) return new Response("Not found", { status: 404 })

  const headers = new Headers({
    "content-type": file.type,
    "cache-control": forever,
    "accept-ranges": "bytes",
  })
  const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get("range") ?? "")
  if (range && (range[1] || range[2])) {
    const size = body.byteLength
    let start = range[1] ? Number(range[1]) : size - Number(range[2])
    let end = range[1] && range[2] ? Number(range[2]) : size - 1
    start = Math.max(0, start)
    end = Math.min(size - 1, end)
    if (start > end) {
      headers.set("content-range", `bytes */${size}`)
      return new Response(null, { status: 416, headers })
    }
    headers.set("content-range", `bytes ${start}-${end}/${size}`)
    return new Response(new Uint8Array(body.subarray(start, end + 1)), {
      status: 206,
      headers,
    })
  }
  return new Response(new Uint8Array(body), { headers })
}
