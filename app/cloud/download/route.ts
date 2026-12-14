import { openCloudFile } from "@/lib/actions/cloud"
import { runAction } from "@/lib/actions/define"
import { getSession } from "@/lib/auth/session"

// One of the member's Nextcloud files, streamed through the portal as
// them: never buffered, with its own name. Next drops a route handler's
// Content-Length (send-response FORBIDDEN_HEADERS), so the browser shows no
// total while it downloads.
export async function GET(request: Request) {
  const session = await getSession()
  if (!session) return new Response("Unauthorized", { status: 401 })
  const path = new URL(request.url).searchParams.get("path") ?? ""
  const file = await runAction(
    openCloudFile,
    { userId: session.user.id, via: "web" },
    { path }
  ).catch(() => null)
  if (!file) return new Response("Not found", { status: 404 })
  const ascii = file.name.replace(/[^\x20-\x7e]|["\\]/g, "_")
  const headers = {
    "Content-Type": "application/octet-stream",
    "Content-Disposition": `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(file.name)}`,
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  }
  return new Response(file.body, { headers })
}
