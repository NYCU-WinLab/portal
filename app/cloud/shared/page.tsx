import { listSharedFiles } from "@/lib/actions/files"
import { runAction } from "@/lib/actions/define"
import { requireActor } from "@/lib/auth/session"

import { FilesPane } from "../files"
import { row } from "../rows"
import { CloudScreen } from "../screen"

export const dynamic = "force-dynamic"

export default async function SharedPage() {
  const actor = await requireActor("/cloud/shared")
  const { entries } = await runAction(listSharedFiles, actor, {})
  return (
    <CloudScreen actor={actor} place="shared">
      <FilesPane
        role="viewer"
        trail={[{ name: "共用", href: "/cloud/shared" }]}
        rows={entries.map((e) => ({ ...row(e), by: e.owner, role: e.role }))}
      />
    </CloudScreen>
  )
}
