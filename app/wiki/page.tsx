import Link from "next/link"

import { PageHeader, SectionHeader } from "@/components/page-header"
import { PortalShell } from "@/components/portal-shell"
import { SearchBox } from "@/components/search-palette"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { runAction } from "@/lib/actions/define"
import { listWikiPages } from "@/lib/actions/wiki"
import { requireActor } from "@/lib/auth/session"
import { categories } from "@/lib/wiki/pages"

import { wikiPage } from "./nav"

export const dynamic = "force-dynamic"

const day = (date: Date) =>
  date.toLocaleDateString("zh-TW", {
    timeZone: "Asia/Taipei",
    month: "numeric",
    day: "numeric",
  })

const row =
  "flex min-h-14 items-center gap-3 border-b border-border transition-colors duration-state hover:text-muted-foreground"

// The wiki's front page: search, what changed lately, then every page by
// when a member meets it.
export default async function WikiHome() {
  const actor = await requireActor("/wiki")
  const pages = await runAction(listWikiPages, actor, {})
  const recent = [...pages]
    .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
    .slice(0, 5)
  const groups = categories
    .map((c) => ({ ...c, pages: pages.filter((p) => p.category === c.key) }))
    .filter((c) => c.pages.length > 0)

  return (
    <PortalShell page={wikiPage}>
      <div className="flex flex-col gap-12">
        <PageHeader
          title="Wiki"
          actions={
            <>
              <Button
                variant="outline"
                render={<Link prefetch href="/wiki/timeline" />}
                nativeButton={false}
              >
                編年史
              </Button>
              <Button render={<Link href="/wiki/new" />} nativeButton={false}>
                新增
              </Button>
            </>
          }
        />
        <SearchBox />
        <section className="flex flex-col gap-2">
          <SectionHeader title="最近更新" />
          <ul className="stagger-rise">
            {recent.map((p) => (
              <li key={p.path}>
                <Link prefetch href={`/wiki/${p.path}`} className={row}>
                  <span className="min-w-0 flex-1 truncate">{p.title}</span>
                  <span className="shrink-0 text-muted-foreground tabular-nums">
                    {day(p.updatedAt)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
        <div className="grid gap-x-8 gap-y-12 md:grid-cols-2">
          {groups.map((group) => (
            <section key={group.key} className="flex min-w-0 flex-col gap-2">
              <SectionHeader title={group.label} />
              <ul className="stagger-rise">
                {group.pages.map((p) => (
                  <li key={p.path}>
                    <Link prefetch href={`/wiki/${p.path}`} className={row}>
                      <span className="min-w-0 flex-1 truncate">{p.title}</span>
                      {p.stale && <Badge variant="warning">待驗證</Badge>}
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </div>
    </PortalShell>
  )
}
