import { getAgentAvatar } from "@/lib/actions/agent-avatars"
import { runAction } from "@/lib/actions/define"
import { avatarResponse } from "@/lib/avatar-response"

// An agent's avatar, for signed-in members only.
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params
  return avatarResponse(request, id, (actor, size) =>
    runAction(getAgentAvatar, actor, { agent_id: id, size })
  )
}
