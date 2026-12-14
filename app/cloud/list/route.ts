import { listCloudFiles } from "@/lib/actions/cloud"
import { errorMessage, runAction } from "@/lib/actions/define"
import { getSession } from "@/lib/auth/session"
import { LINK_EXPIRED } from "@/lib/nextcloud"
import { Refusal } from "@/lib/refusal"
import { z } from "zod"

// One folder of the member's Nextcloud files as JSON, for /cloud to open
// folders without a page load and to fetch ahead. A GET, not a server
// action: server actions run one at a time, so a prefetch would hold up
// the folder the member clicked.
export async function GET(request: Request) {
  const session = await getSession()
  if (!session)
    return answer({ error: "登入已過期，請重新整理頁面", reload: true }, 401)
  const path = new URL(request.url).searchParams.get("path") ?? "/"
  try {
    const result = await runAction(
      listCloudFiles,
      { userId: session.user.id, via: "web" },
      { path }
    )
    if (!result.linked)
      return answer({ error: "還沒有連結 Nextcloud", relink: true }, 409)
    return answer(
      { member: session.user.id, path: result.path, entries: result.entries },
      200
    )
  } catch (failure) {
    if (failure instanceof Refusal || failure instanceof z.ZodError) {
      const error = errorMessage(failure)
      return answer({ error, relink: error === LINK_EXPIRED }, 400)
    }
    return answer({ error: "Nextcloud 暫時連不上" }, 502)
  }
}

const answer = (body: object, status: number) =>
  Response.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  })
