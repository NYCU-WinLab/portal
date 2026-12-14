import { claimAgentRegistration } from "@/lib/actions/agents"
import { traced } from "@/lib/otel"

// Trades a one-time code from register_agent for a new agent key (issue
// 506). The code is the only credential, so there is no session. The key
// is the whole plain-text body, so a shell can pipe it into a config file
// without it ever being printed; nothing here logs the code or the key.
export async function POST(request: Request) {
  const type = request.headers.get("content-type") ?? ""
  let code = ""
  if (type.includes("application/json")) {
    const body = (await request.json().catch(() => null)) as {
      code?: unknown
    } | null
    code = typeof body?.code === "string" ? body.code : ""
  } else {
    const form = await request.formData().catch(() => null)
    const value = form?.get("code")
    code = typeof value === "string" ? value : ""
  }
  const result = await traced("agent claim", {}, () =>
    claimAgentRegistration(code.trim())
  )
  const headers = {
    "cache-control": "no-store",
    "content-type": "text/plain; charset=utf-8",
  }
  if (!result.ok)
    return new Response(`${result.error}\n`, { status: result.status, headers })
  return new Response(result.token, { headers })
}
