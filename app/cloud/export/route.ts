import { exportMyFiles } from "@/lib/actions/files-export"
import { errorMessage, runAction } from "@/lib/actions/define"
import { getSession } from "@/lib/auth/session"
import { Refusal } from "@/lib/refusal"
import { zipStream } from "@/lib/zip"

// All of the member's own files (not the trash) as one zip, streamed: no file
// is held whole. Each file is fetched from the file service with a ticket made
// as the zip reaches it. Next drops a route handler's Content-Length, so the
// browser shows no total while it downloads.
export async function GET() {
  const session = await getSession()
  if (!session) return new Response("Unauthorized", { status: 401 })
  let files
  try {
    files = (
      await runAction(
        exportMyFiles,
        { userId: session.user.id, via: "web" },
        {}
      )
    ).files
  } catch (failure) {
    if (failure instanceof Refusal)
      return new Response(errorMessage(failure), { status: 400 })
    return new Response("Unavailable", { status: 502 })
  }
  const entries = async function* () {
    for (const file of files)
      yield {
        name: file.path,
        modified: file.modified,
        data: (async function* () {
          const response = await fetch(await file.address())
          if (!response.ok || !response.body)
            throw new Error(`File service answered ${response.status}`)
          yield* response.body as unknown as AsyncIterable<Uint8Array>
        })(),
      }
  }
  const stamp = new Date().toISOString().slice(0, 10)
  return new Response(zipStream(entries()), {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="winlab-files-${stamp}.zip"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  })
}
