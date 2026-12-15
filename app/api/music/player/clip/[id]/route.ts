import { playerAuthorized } from "@/lib/actions/music-player"
import { clipFile } from "@/lib/actions/music-clips"

// The player on the lab network fetches an uploaded clip here
// (clip:<id> in the queue), with MUSIC_PLAYER_TOKEN.
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  if (!playerAuthorized(request)) return new Response(null, { status: 401 })
  const { id } = await params
  const clip = await clipFile(`clip:${id}`)
  if (!clip) return new Response(null, { status: 404 })
  return new Response(clip.response.body, {
    headers: {
      "Content-Type": clip.type,
      "Content-Length": String(clip.size),
      "Cache-Control": "no-store",
    },
  })
}
