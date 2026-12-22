import { POST } from "@/app/mcp/route"
import { warmUp } from "@/lib/mcp/warm-up"
import { emitErrorLog } from "@/lib/otel"

export const dynamic = "force-dynamic"

let warming: Promise<void> | undefined

// The container's health check (compose.yaml): a deploy sends traffic to a
// new container only once this answers 200. The work runs once per process.
export async function GET() {
  try {
    await (warming ??= warmUp(POST))
  } catch (error) {
    warming = undefined
    emitErrorLog(error, { "http.route": "/mcp/ready" })
    return new Response("not ready", { status: 503 })
  }
  return new Response("ready", { headers: { "cache-control": "no-store" } })
}
