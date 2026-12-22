import type { Actor } from "@/lib/actions/define"
import { getSession } from "@/lib/auth/session"

// Serves one avatar, a member's or an agent's, to signed-in members only;
// ?size=large is the profile's. Without ?v the browser keeps it but asks
// again every time, so a new picture shows at once (a 304 when unchanged).
// With ?v=<version>, as lists that carry the version link it, the bytes at
// that version never change: the browser keeps them for a year and a long
// list asks for none again. Someone without a picture is a normal answer, a
// 204 for a minute: the image fails to load and the initial shows. A 404
// would count as an error in the traces (issue 835).

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const none = { "Cache-Control": "private, max-age=60" }

type Image = { contentType: string; version: string; base64: string }

export async function avatarResponse(
  request: Request,
  id: string,
  read: (actor: Actor, size: "small" | "large") => Promise<Image | null>
) {
  const session = await getSession()
  if (!session) return new Response("Unauthorized", { status: 401 })
  if (!UUID.test(id))
    return new Response("Not found", { status: 404, headers: none })
  const query = new URL(request.url).searchParams
  const size = query.get("size") === "large" ? "large" : "small"
  const avatar = await read(
    { userId: session.user.id, via: "web" },
    size
  ).catch(() => "failed" as const)
  // A database hiccup is not "no avatar": nothing is cached for it.
  if (avatar === "failed")
    return new Response("Unavailable", {
      status: 503,
      headers: { "Cache-Control": "no-store" },
    })
  if (!avatar) return new Response(null, { status: 204, headers: none })
  const etag = `"${avatar.version}-${size}"`
  const pinned = query.get("v") === avatar.version
  const headers = {
    "Cache-Control": pinned
      ? "private, max-age=31536000, immutable"
      : "private, no-cache",
    ETag: etag,
    "X-Content-Type-Options": "nosniff",
  }
  if (request.headers.get("if-none-match") === etag)
    return new Response(null, { status: 304, headers })
  return new Response(Buffer.from(avatar.base64, "base64"), {
    headers: { ...headers, "Content-Type": avatar.contentType },
  })
}
