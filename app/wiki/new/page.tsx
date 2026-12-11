import { PageHeader } from "@/components/page-header"
import { PortalShell } from "@/components/portal-shell"
import { requireActor } from "@/lib/auth/session"

import { Editor } from "../editor"
import { wikiPage } from "../nav"

export const dynamic = "force-dynamic"

export default async function NewWikiPage() {
  await requireActor("/wiki/new")
  return (
    <PortalShell page={wikiPage}>
      <div className="flex flex-col gap-12">
        <PageHeader title="新增頁面" />
        <Editor
          page={{
            path: "",
            category: "life",
            title: "",
            summary: "",
            body: "",
          }}
        />
      </div>
    </PortalShell>
  )
}
