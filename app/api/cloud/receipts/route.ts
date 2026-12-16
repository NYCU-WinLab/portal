import { parseKeys, readTicket } from "@/files/ticket"
import { takeReceipt } from "@/lib/actions/files"
import { filesConfigured } from "@/lib/files"

// The file service (files/) reports each finished upload here, signed with
// the key it shares with the portal, until the answer is stored or gone.
export async function POST(request: Request) {
  if (!filesConfigured()) return new Response(null, { status: 404 })
  const receipt = await readTicket(
    parseKeys(process.env.FILES_KEYS),
    request.headers.get("authorization")?.replace(/^Bearer /, ""),
    "receipt"
  )
  if (!receipt) return new Response(null, { status: 401 })
  return Response.json(await takeReceipt(receipt))
}
