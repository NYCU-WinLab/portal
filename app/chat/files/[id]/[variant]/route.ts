import { openChatAttachment } from "@/lib/actions/chat-attachments"
import { runAction } from "@/lib/actions/define"
import { getSession } from "@/lib/auth/session"

// Every chat file passes through here (issue 519): the session, then the
// channel, are checked on every request. The browser may keep a copy but
// must ask again each time (no-cache), so a member who left the channel or
// a deleted file gets nothing; an unchanged file answers 304. Anything that
// is not an image is a download only, in a sandbox, so a file never runs
// as a page on this site.
const variants = new Set(["thumb", "large", "full"])

export async function GET(
  request: Request,
  { params }: RouteContext<"/chat/files/[id]/[variant]">
) {
  const { id, variant } = await params
  if (!variants.has(variant) || !/^[0-9a-f-]{36}$/.test(id))
    return new Response("Not found", { status: 404 })
  const session = await getSession()
  if (!session) return new Response("Sign in first", { status: 401 })

  const file = await runAction(
    openChatAttachment,
    { userId: session.user.id, via: "web" },
    { attachment_id: id, variant: variant as "thumb" | "large" | "full" }
  ).catch(() => null)
  if (!file) return new Response("Not found", { status: 404 })

  // The bytes under an id never change.
  const etag = `"${id}-${variant}"`
  const common = {
    "cache-control": "private, no-cache",
    etag,
    "x-content-type-options": "nosniff",
    "content-security-policy": "sandbox; default-src 'none'",
  }
  if (request.headers.get("if-none-match") === etag) {
    await file.body.cancel()
    return new Response(null, { status: 304, headers: common })
  }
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
