import { ZodError } from "zod"

import { callRecordingFile } from "@/lib/actions/call-extras"
import { runAction } from "@/lib/actions/define"
import { getSession } from "@/lib/auth/session"
import { Refusal } from "@/lib/refusal"

// One file of a recorded call, streamed from meet: the video (with Range, so
// the player can seek) or its transcript. The call_recording_file action
// decides whether this member may have it.
export const runtime = "nodejs"

const passed = [
  "accept-ranges",
  "content-length",
  "content-range",
  "content-type",
  "content-disposition",
]

export async function GET(
  request: Request,
  {
    params,
  }: RouteContext<"/api/chat/calls/[id]/recordings/[recording]/[file]">
) {
  const session = await getSession()
  if (!session) return new Response(null, { status: 401 })
  const { id, recording, file } = await params
  let upstream: Response
  try {
    upstream = await runAction(
      callRecordingFile,
      { userId: session.user.id, via: "web" },
      {
        call_id: id,
        recording_id: recording,
        file,
        range: request.headers.get("range"),
      }
    )
  } catch (error) {
    const status =
      error instanceof Refusal || error instanceof ZodError ? 404 : 502
    return new Response(null, { status })
  }
  const headers = new Headers({
    "cache-control": "private, no-store",
    "x-content-type-options": "nosniff",
    "content-security-policy": "sandbox; default-src 'none'",
  })
  for (const name of passed) {
    const value = upstream.headers.get(name)
    if (value) headers.set(name, value)
  }
  return new Response(upstream.body, { status: upstream.status, headers })
}
