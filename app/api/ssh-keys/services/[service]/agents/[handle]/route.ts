import { readServiceAgent } from "@/lib/actions/keys"

import { bearer, refuse } from "../../../../respond"

// GET /api/ssh-keys/services/<slug>/agents/<handle>: which agent the handle
// names now, for a machine with the service's read key. A handle nobody has
// is {"agent": null} with 200, so a caller never takes a missing route or an
// outage for an agent that is gone.
export async function GET(
  request: Request,
  { params }: { params: Promise<{ service: string; handle: string }> }
) {
  const { service, handle } = await params
  const token = bearer(request)
  if (!token) return refuse(401, "missing bearer key", service)
  const result = await readServiceAgent(token, service, handle)
  if ("refused" in result)
    return refuse(
      result.refused,
      result.refused === 401
        ? "unknown read key"
        : "this key reads another service",
      service
    )
  return Response.json(result, { headers: { "cache-control": "no-store" } })
}
