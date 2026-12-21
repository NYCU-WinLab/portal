import { openLink } from "@/lib/actions/files-share"
import { getSession } from "@/lib/auth/session"
import { filesConfigured } from "@/lib/files"
import { RateLimited, Refusal } from "@/lib/refusal"

// A file behind a share link: to the file service with a ticket of 5
// minutes, so the link's end and its closing hold from the next download on.
export async function GET(
  request: Request,
  { params }: { params: Promise<{ token: string }> }
) {
  const { token } = await params
  const inside = new URL(request.url).searchParams.get("in") ?? undefined
  const plain = (text: string, status: number, headers?: HeadersInit) =>
    new Response(text, {
      status,
      headers: { "content-type": "text/plain; charset=utf-8", ...headers },
    })
  if (!filesConfigured()) return plain("找不到這個檔案", 404)
  try {
    const found = await openLink(
      token,
      inside,
      false,
      (await getSession())?.user.id ?? null
    )
    const file = await found?.download()
    if (!file) return plain("找不到這個檔案", 404)
    return new Response(null, {
      status: 302,
      headers: {
        location: file.url,
        "cache-control": "no-store",
        "referrer-policy": "same-origin",
      },
    })
  } catch (error) {
    // Only a used up limit is 429; any other refusal (the file service
    // timing out or failing) stays 503.
    if (error instanceof RateLimited)
      return plain(error.message, 429, {
        "retry-after": String(error.retryAfter),
      })
    if (error instanceof Refusal) return plain(error.message, 503)
    throw error
  }
}
