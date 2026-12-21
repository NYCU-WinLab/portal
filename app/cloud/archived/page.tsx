import { runAction } from "@/lib/actions/define"
import { listProjects } from "@/lib/actions/files-projects"
import { requireActor } from "@/lib/auth/session"
import { bytes } from "@/lib/bytes"

import { FilesPane } from "../files"
import { when } from "../rows"
import { CloudScreen } from "../screen"

export const dynamic = "force-dynamic"

// The projects that ended, out of the everyday list: read only for the
// people who were in them (issue 786).
export default async function ArchivedPage() {
  const actor = await requireActor("/cloud/archived")
  const { projects } = await runAction(listProjects, actor, { archived: true })
  return (
    <CloudScreen place="archived">
      <FilesPane
        role="viewer"
        noun="封存的專案"
        trail={[{ name: "已封存", href: "/cloud/archived" }]}
        rows={projects.map((p) => ({
          id: p.folder_id,
          name: p.name,
          kind: "folder",
          size: bytes(p.stored),
          time: when(p.archived_at!),
        }))}
      />
    </CloudScreen>
  )
}
