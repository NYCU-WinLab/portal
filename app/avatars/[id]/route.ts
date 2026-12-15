import { getMemberAvatar } from "@/lib/actions/avatars"
import { runAction } from "@/lib/actions/define"
import { avatarResponse } from "@/lib/avatar-response"

// A member's avatar, for signed-in members only.
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params
  return avatarResponse(request, id, (actor, size) =>
    runAction(getMemberAvatar, actor, { user_id: id, size })
  )
}
