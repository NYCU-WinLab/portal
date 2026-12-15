import { z } from "zod"

import { getSession } from "@/lib/auth/session"
import { recordLaunch } from "@/lib/otel"

const ms = z.number().int().min(0).max(600_000)
const launch = z.object({
  /** When the outline was on screen, on a launch that had one. */
  shell: ms.optional(),
  ttfb: ms,
  fcp: ms,
  load: ms,
  fonts: z.number().int().min(0).max(1000),
})

// How long the installed app took to open, from the phone itself: a slow
// launch there does not show in the server's spans. Times and counts only.
export async function POST(request: Request) {
  if (!(await getSession())) return new Response(null, { status: 401 })
  const body = launch.safeParse(await request.json().catch(() => null))
  if (!body.success) return new Response(null, { status: 400 })
  recordLaunch({
    ...body.data,
    ios: /iPhone|iPad/.test(request.headers.get("user-agent") ?? ""),
  })
  return new Response(null, { status: 204 })
}
