import { listTrash } from "@/lib/actions/files"
import { runAction } from "@/lib/actions/define"
import { requireActor } from "@/lib/auth/session"

import { daysUntil, row } from "../rows"
import { CloudScreen } from "../screen"
import { TrashPane } from "../trash-pane"

export const dynamic = "force-dynamic"

export default async function TrashPage() {
  const actor = await requireActor("/cloud/trash")
  const { entries } = await runAction(listTrash, actor, {})
  return (
    <CloudScreen actor={actor} place="trash">
      <TrashPane
        rows={entries.map((e) => ({
          ...row(e),
          time: `剩 ${daysUntil(e.removed_on)} 天`,
        }))}
      />
    </CloudScreen>
  )
}
