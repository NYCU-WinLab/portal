import { PortalShell } from "@/components/portal-shell"
import { runAction } from "@/lib/actions/define"
import { listActivity, listQueue } from "@/lib/actions/music"
import { requireActor } from "@/lib/auth/session"

import { Activity } from "../activity"
import { Queue } from "../queue"
import { musicNav, musicPage } from "../nav"

export const dynamic = "force-dynamic"

export default async function QueuePage() {
  const actor = await requireActor("/music/queue")
  const [queue, activity] = await Promise.all([
    runAction(listQueue, actor, {}),
    runAction(listActivity, actor, { limit: 20 }),
  ])
  return (
    <PortalShell page={musicPage} nav={musicNav} layout="wide" footer={false}>
      <div className="flex flex-col gap-12 pb-20">
        <Queue items={queue.items} />
        <Activity activities={activity.activities} />
      </div>
    </PortalShell>
  )
}
