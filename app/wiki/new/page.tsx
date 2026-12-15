import { PageHeader } from "@/components/page-header"
import { PortalShell } from "@/components/portal-shell"
import { runAction } from "@/lib/actions/define"
import { listWikiCategories } from "@/lib/actions/wiki-categories"
import { requireActor } from "@/lib/auth/session"
import { wikiPath } from "@/lib/wiki/links"

import { Editor } from "../editor"
import { bindableMembers } from "../members"
import { wikiPage } from "../nav"

export const dynamic = "force-dynamic"

// A new page; a link to a missing page arrives with ?path=, which fills in
// the address and, from its first folder, the category.
export default async function NewWikiPage({
  searchParams,
}: PageProps<"/wiki/new">) {
  const actor = await requireActor("/wiki/new")
  const { path: raw } = await searchParams
  const given = (typeof raw === "string" && wikiPath(raw)) || ""
  const folder = given.split("/")[0]
  const { categories } = await runAction(listWikiCategories, actor, {})
  const category = categories.find((c) => c.slug === folder)?.slug ?? "life"
  // ?path=events alone starts a page in that folder.
  const path = given === category ? `${category}/` : given
  const { members } = await bindableMembers(actor, null)
  return (
    <PortalShell page={wikiPage}>
      <div className="flex flex-col gap-12">
        <PageHeader title="新增頁面" />
        <Editor
          categories={categories}
          members={members}
          page={{
            path,
            category,
            title: "",
            summary: "",
            body: "",
          }}
        />
      </div>
    </PortalShell>
  )
}
