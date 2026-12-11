import { Refusal, runAction } from "@/lib/actions/define"
import { getWikiPage } from "@/lib/actions/wiki"
import { requireActor } from "@/lib/auth/session"

// Where wiki.winlab.tw sends every old address: /wiki/legacy/<old path>
// opens the page that took it over (its oldPaths), or the wiki home when no
// page did. Members only, like the old site.
export async function GET(
  _request: Request,
  { params }: RouteContext<"/wiki/legacy/[...path]">
) {
  const { path } = await params
  const old = path.map(decodeURIComponent).join("/")
  const actor = await requireActor(`/wiki/legacy/${path.join("/")}`)
  let target = "/wiki"
  try {
    const page = await runAction(getWikiPage, actor, { path: old })
    target = `/wiki/${page.path}`
  } catch (error) {
    if (!(error instanceof Refusal)) throw error
  }
  // Relative, so it stays on whatever host the member came in on.
  return new Response(null, { status: 302, headers: { location: target } })
}
