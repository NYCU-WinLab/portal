import { readWikiFile } from "@/lib/actions/wiki"
import { getSession } from "@/lib/auth/session"

// A wiki picture or PDF, for members only. The sandbox policy keeps an SVG
// opened on its own from running anything on this site.
export async function GET(
  _request: Request,
  { params }: RouteContext<"/wiki/files/[name]">
) {
  if (!(await getSession())) return new Response(null, { status: 401 })
  const file = await readWikiFile((await params).name)
  if (!file) return new Response(null, { status: 404 })
  return new Response(new Uint8Array(file.data), {
    headers: {
      "content-type": file.type,
      "cache-control": "private, max-age=86400",
      "content-security-policy":
        "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      "x-content-type-options": "nosniff",
    },
  })
}
