import { authorizeAgentCertificate } from "@/lib/actions/agent-ssh"
import { emitErrorLog } from "@/lib/otel"

import { callerAddress, limited, noStore, readBody, refuse } from "../../common"

// POST /api/ssh-ca/agents/authorize: the AUTHORIZING webhook of the lab CA's
// portal-agents provisioner (issue 826), asked with the finished
// certificate just before it is signed. Apart from ../../authorize, which
// answers for members: step-ca does not say which provisioner is asking,
// and this one may only ever sign what an agent just requested.
export async function POST(request: Request) {
  if (limited(callerAddress(request)))
    return refuse(429, "too many requests", "agents-authorize")
  const body = await readBody(request)
  if (body === undefined)
    return refuse(400, "body is not JSON", "agents-authorize")
  try {
    const allow = await authorizeAgentCertificate(
      (body as { sshCertificate?: unknown } | null)?.sshCertificate
    )
    return Response.json({ allow }, { headers: noStore })
  } catch (error) {
    emitErrorLog(error, { route: "ssh-ca-agents-authorize" })
    return refuse(503, "cannot check the request now", "agents-authorize")
  }
}
