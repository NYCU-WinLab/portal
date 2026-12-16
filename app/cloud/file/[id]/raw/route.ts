import { runAction } from "@/lib/actions/define"
import { getFile } from "@/lib/actions/files"
import { getSession } from "@/lib/auth/session"

// What a browser may draw by itself. Anything else, SVG and HTML above all,
// would run as a page of the portal.
const types: Record<string, string> = {
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
}

// A cloud file's bytes for its preview, read as the member who looks.
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await getSession()
  if (!session) return new Response("Unauthorized", { status: 401 })
  const { id } = await params
  const file = await runAction(
    getFile,
    { userId: session.user.id, via: "web" },
    { id }
  ).catch(() => null)
  const type = file && types[file.name.split(".").at(-1)!.toLowerCase()]
  if (!type) return new Response("Not found", { status: 404 })
  return new Response(Buffer.from(file.base64, "base64"), {
    headers: {
      "Content-Type": type,
      "Cache-Control": "private, max-age=300",
      "Content-Security-Policy": "sandbox; default-src 'none'",
      "X-Content-Type-Options": "nosniff",
    },
  })
}
