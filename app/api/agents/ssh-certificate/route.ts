import { issueSshCertificate, recordRefusedKey } from "@/lib/actions/agent-ssh"
import { errorMessage, Refusal, runAction } from "@/lib/actions/define"
import { authenticate, readText } from "@/lib/api-key-http"
import { clientName } from "@/lib/client-name"
import { RateLimited } from "@/lib/refusal"
import { ZodError } from "zod"

// POST /api/agents/ssh-certificate (issue 826): issue_ssh_certificate for an
// agent with nothing but ssh-keygen and curl. The body is the .pub file, the
// answer the line of the -cert.pub file, both plain text:
//   curl -fsS -H "Authorization: Bearer $KEY" --data-binary @id.pub \
//     https://portal.winlab.tw/api/agents/ssh-certificate -o id-cert.pub
// ?hours= is the only thing an agent may ask for.

const MAX_BYTES = 16 * 1024

const text = (status: number, body: string, headers = {}) =>
  new Response(`${body}\n`, {
    status,
    headers: {
      "cache-control": "no-store",
      "content-type": "text/plain; charset=utf-8",
      ...headers,
    },
  })

export async function POST(request: Request) {
  const holder = await authenticate(request, { agents: true })
  if (holder instanceof Response) {
    const token = /^Bearer (wag_\S{1,200})$/i.exec(
      request.headers.get("authorization") ?? ""
    )?.[1]
    if (token) await recordRefusedKey(token)
    const { error } = (await holder.json()) as { error: string }
    return text(holder.status, error)
  }
  if (holder.agent !== "account") return text(403, "an agent key is required")
  const { hours, ...unknown } = Object.fromEntries(
    new URL(request.url).searchParams
  )
  if (Object.keys(unknown).length > 0)
    return text(400, `unknown parameter: ${Object.keys(unknown)[0]}`)
  const key = await readText(request, MAX_BYTES)
  if (key instanceof Response) return text(key.status, "body too large")
  try {
    const { certificate } = await runAction(
      issueSshCertificate,
      {
        userId: holder.userId,
        via: "api",
        tokenId: holder.keyId,
        client: clientName(request),
        agent: holder.agent,
        agentId: holder.agentId,
      },
      { public_key: key, ...(hours !== undefined && { hours: Number(hours) }) }
    )
    return text(200, certificate)
  } catch (error) {
    if (error instanceof RateLimited)
      return text(429, error.message, {
        "retry-after": String(error.retryAfter),
      })
    if (error instanceof ZodError) return text(400, errorMessage(error))
    if (error instanceof Refusal) return text(403, error.message)
    throw error
  }
}
