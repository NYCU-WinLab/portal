import { createWriteStream } from "node:fs"
import { mkdir, rm } from "node:fs/promises"
import { join } from "node:path"
import { Readable, Transform } from "node:stream"
import { pipeline } from "node:stream/promises"

import { errorMessage, runAction } from "@/lib/actions/define"
import {
  clipUploadDir,
  MAX_CLIP_BYTES,
  receiveMusicUpload,
} from "@/lib/actions/music-clips"
import { getSession } from "@/lib/auth/session"

// One clip per request, as the raw body: PUT /api/music/upload?name=. The
// body streams to a temp file, so the limit is checked while it arrives,
// then receive_music_upload takes it from there.
export async function PUT(request: Request) {
  const session = await getSession()
  if (!session) return Response.json({ error: "請先登入" }, { status: 401 })
  if (!request.body)
    return Response.json({ error: "沒有檔案" }, { status: 400 })

  await mkdir(clipUploadDir, { recursive: true })
  const file = join(clipUploadDir, crypto.randomUUID())
  let size = 0
  try {
    await pipeline(
      Readable.fromWeb(
        request.body as unknown as import("node:stream/web").ReadableStream
      ),
      new Transform({
        transform(chunk: Buffer, _encoding, done) {
          size += chunk.length
          done(
            size > MAX_CLIP_BYTES
              ? new Error(`檔案超過 ${MAX_CLIP_BYTES / 1024 / 1024} MB`)
              : null,
            chunk
          )
        },
      }),
      createWriteStream(file)
    )
    const result = await runAction(
      receiveMusicUpload,
      { userId: session.user.id, via: "web" },
      { name: new URL(request.url).searchParams.get("name") ?? "", file }
    )
    return Response.json(result)
  } catch (error) {
    await rm(file, { force: true })
    return Response.json({ error: errorMessage(error) }, { status: 400 })
  }
}
