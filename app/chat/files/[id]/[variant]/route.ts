import { openChatAttachment } from "@/lib/actions/chat-attachments"
import { runAction } from "@/lib/actions/define"
import { mediaActor } from "@/lib/media-actor"

// Every chat file passes through here (issue 519): the session (or the lab
// app's token, as for photos: mediaActor), then the channel, are checked on
// every request. The browser may keep a copy but
// must ask again each time (no-cache), so a member who left the channel or
// a deleted file gets nothing; an unchanged file answers 304. Anything that
// is not an image is a download only, and next.config.ts puts every
// file in a CSP sandbox, so a file never runs as a page on this site.
const variants = new Set(["thumb", "large", "full"])

export async function GET(
  request: Request,
  { params }: RouteContext<"/chat/files/[id]/[variant]">
) {
  const start = performance.now()
  const { id, variant } = await params
  if (!variants.has(variant) || !/^[0-9a-f-]{36}$/.test(id))
    return new Response("Not found", { status: 404 })
  const actor = await mediaActor(request)
  const authDone = performance.now()
  if (actor instanceof Response) return actor

  // The bytes under an id never change.
  const etag = `"${id}-${variant}"`
  const file = await runAction(
    openChatAttachment,
    actor,
    {
      attachment_id: id,
      variant: variant as "thumb" | "large" | "full",
      known: request.headers.get("if-none-match")?.includes(etag) ?? false,
    }
  ).catch(() => null)
  if (!file) return new Response("Not found", { status: 404 })

  // Durations only, so a measurement can split server time from network.
  const actionDone = performance.now()
  const common = {
    "server-timing": `auth;dur=${(authDone - start).toFixed(1)}, action;dur=${(actionDone - authDone).toFixed(1)}`,
    "cache-control": "private, no-cache",
    etag,
    "x-content-type-options": "nosniff",
  }
  if (!file.body) return new Response(null, { status: 304, headers: common })
  const download =
    file.kind === "file" || new URL(request.url).searchParams.has("download")
  const headers = new Headers({
    ...common,
    "content-type":
      file.kind === "image" ? file.contentType : "application/octet-stream",
  })
  if (file.size) headers.set("content-length", String(file.size))
  if (download) {
    // An image was encoded again (HEIC became JPEG): name it for what it is.
    const name =
      file.kind === "image"
        ? `${file.name.replace(/\.[^.]+$/, "")}.${file.contentType.split("/")[1].replace("jpeg", "jpg")}`
        : file.name
    headers.set(
      "content-disposition",
      `attachment; filename*=UTF-8''${encodeURIComponent(name)}`
    )
  }
  return new Response(file.body, { headers })
}
