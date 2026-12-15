import { runningVersion } from "@/lib/running-version"

export const dynamic = "force-dynamic"

// Which build runs, for open pages to compare with their own
// (lib/new-version.ts). The footer shows the same to anyone.
export function GET() {
  return Response.json(
    { version: runningVersion() },
    { headers: { "cache-control": "no-store" } }
  )
}
