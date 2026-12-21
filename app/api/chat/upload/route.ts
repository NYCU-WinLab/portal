import { createWriteStream } from "node:fs"
import { mkdir, rm } from "node:fs/promises"
import { join } from "node:path"
import { Readable, Transform } from "node:stream"
import { pipeline } from "node:stream/promises"

import {
  chatUploadDir,
  receiveChatUpload,
} from "@/lib/actions/chat-attachments"
import { errorMessage, runAction } from "@/lib/actions/define"
import { MAX_ATTACHMENT_BYTES } from "@/lib/chat/attachment-media"
import { mediaActor } from "@/lib/media-actor"

// One chat file per request, as the raw body: PUT /api/chat/upload
// ?channel=&name=. The body streams to a temp file, so the limit is
// checked while it arrives, then receive_chat_upload takes it from there.
// The website session or the lab app's token (issue 812): the app's share
// sheet sends files as a raw body that a background upload can carry on.
export async function PUT(request: Request) {
  const actor = await mediaActor(request)
  if (actor instanceof Response) return actor
  if (!request.body)
    return Response.json({ error: "沒有檔案" }, { status: 400 })
  const params = new URL(request.url).searchParams

  await mkdir(chatUploadDir, { recursive: true })
  const file = join(chatUploadDir, crypto.randomUUID())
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
            size > MAX_ATTACHMENT_BYTES
              ? new Error(`檔案超過 ${MAX_ATTACHMENT_BYTES / 1024 / 1024} MB`)
              : null,
            chunk
          )
        },
      }),
      createWriteStream(file)
    )
    const result = await runAction(receiveChatUpload, actor, {
      channel_id: params.get("channel") ?? "",
      name: params.get("name") ?? "",
      file,
    })
    return Response.json(result)
  } catch (error) {
    await rm(file, { force: true })
    return Response.json({ error: errorMessage(error) }, { status: 400 })
  }
}
