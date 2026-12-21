import { getBentoMenuImage } from "@/lib/actions/bento-restaurants"
import { runAction } from "@/lib/actions/define"
import { mediaActor } from "@/lib/media-actor"

// The menu photo, for members signed in or in the lab's app; the page and
// the bento card link here.
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const actor = await mediaActor(request)
  if (actor instanceof Response) return actor
  const { id } = await params
  const { image } = await runAction(getBentoMenuImage, actor, {
    restaurantId: id,
  }).catch(() => ({ image: null }))
  if (!image) return new Response("Not found", { status: 404 })
  return new Response(Buffer.from(image.base64, "base64"), {
    headers: {
      "Content-Type": image.contentType,
      "Cache-Control": "private, max-age=86400",
      "X-Content-Type-Options": "nosniff",
    },
  })
}
