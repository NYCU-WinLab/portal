import { createHash } from "node:crypto"

import { parseKeys, readTicket } from "@/files/ticket"
import {
  checkDrivePassword,
  driveOp,
  runDrive,
  statusOf,
} from "@/lib/actions/files-drive"
import { filesConfigured } from "@/lib/files"
import { emitErrorLog } from "@/lib/otel"

// The network drive (issue 720): the file service asks one question per
// WebDAV request, signed with the key it shares with the portal, for the
// member whose drive password came with it. Never called by a browser.
export async function POST(request: Request) {
  if (!filesConfigured()) return new Response(null, { status: 404 })
  const body = Buffer.from(await request.arrayBuffer())
  const ticket = await readTicket(
    parseKeys(process.env.FILES_KEYS),
    request.headers.get("authorization")?.replace(/^Bearer /, ""),
    "drive"
  )
  const sha256 = createHash("sha256").update(body).digest("hex")
  if (!ticket || ticket.size !== body.length || ticket.sha256 !== sha256)
    return Response.json({ error: "ticket" }, { status: 403 })

  let input: { user?: unknown; password?: unknown }
  try {
    input = JSON.parse(body.toString("utf8"))
  } catch {
    return Response.json({ error: "body" }, { status: 400 })
  }
  const actor =
    typeof input.user === "string" && typeof input.password === "string"
      ? await checkDrivePassword(input.user, input.password)
      : null
  if (!actor) return Response.json({ error: "credentials" }, { status: 401 })
  try {
    return Response.json(await runDrive(actor, driveOp.parse(input)))
  } catch (error) {
    const status = statusOf(error)
    if (status === null) {
      emitErrorLog(error, { "cloud.drive": "op" })
      return Response.json({ error: "failed" }, { status: 500 })
    }
    return Response.json(
      { error: (error as Error).message || String(status) },
      { status }
    )
  }
}
