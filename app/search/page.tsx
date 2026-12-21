import { EmptyState } from "@/components/empty-state"
import { PageHeader } from "@/components/page-header"
import { PortalShell } from "@/components/portal-shell"
import { SearchBox } from "@/components/search-palette"
import { SearchResults } from "@/components/search-results"
import { runAction } from "@/lib/actions/define"
import { search } from "@/lib/actions/search"
import { requireActor } from "@/lib/auth/session"

export const dynamic = "force-dynamic"

// The full results of one search, for a link or a phone; Ctrl K shows the
// same groups in an overlay.
export default async function SearchPage({
  searchParams,
}: PageProps<"/search">) {
  const q = (await searchParams).q
  const query = typeof q === "string" ? q.trim() : ""
  const actor = await requireActor(`/search?q=${encodeURIComponent(query)}`)
  const result = query
    ? await runAction(search, actor, { query, limit: 10 })
    : null
  const empty =
    result &&
    !result.actions.length &&
    !result.wiki.length &&
    !result.pages.length &&
    !result.photos.length &&
    !result.messages.length &&
    !result.files.length
  return (
    <PortalShell page={{ label: "搜尋", href: "/search", tip: "全站搜尋" }}>
      <div className="flex flex-col gap-12">
        <PageHeader title="搜尋" />
        <SearchBox defaultValue={query} />
        {empty && <EmptyState noun="結果" query={query} />}
        {result && <SearchResults result={result} />}
      </div>
    </PortalShell>
  )
}
