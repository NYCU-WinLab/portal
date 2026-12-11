import Link from "next/link"

import { PageHeader, SectionHeader } from "@/components/page-header"
import { PortalShell } from "@/components/portal-shell"
import { Button } from "@/components/ui/button"
import { runAction } from "@/lib/actions/define"
import { listWikiTimeline } from "@/lib/actions/wiki-links"
import { requireActor } from "@/lib/auth/session"

import { wikiPage } from "../nav"

export const dynamic = "force-dynamic"

const row =
  "flex min-h-14 items-center gap-4 border-b border-border transition-colors duration-state hover:text-muted-foreground"

const month = (date: string | null) => (date ? date.slice(0, 7) : "")
const monthLabel = (key: string) =>
  key ? `${key.slice(0, 4)} 年 ${Number(key.slice(5, 7))} 月` : "沒有日期"
const dayOf = (date: string | null) =>
  date ? `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}` : ""

// The lab's chronicle: every event page by the day it happened, grouped by
// month, newest first. An event links on to its people and places.
export default async function WikiTimeline() {
  const actor = await requireActor("/wiki/timeline")
  const events = await runAction(listWikiTimeline, actor, { limit: 500 })
  const months = [...new Set(events.map((e) => month(e.happenedOn)))]

  return (
    <PortalShell page={wikiPage}>
      <div className="flex flex-col gap-12">
        <PageHeader
          title="編年史"
          actions={
            <Button
              nativeButton={false}
              render={<Link href="/wiki/new?path=events" />}
            >
              記一件事
            </Button>
          }
        />
        {months.length === 0 && (
          <p className="text-muted-foreground">
            還沒有事件。在分類選「事件」寫一頁，用 [[people/名字]] 連到人物。
          </p>
        )}
        {months.map((key) => (
          <section key={key || "undated"} className="flex flex-col gap-2">
            <SectionHeader title={monthLabel(key)} />
            <ul className="stagger-rise">
              {events
                .filter((e) => month(e.happenedOn) === key)
                .map((e) => (
                  <li key={e.path}>
                    <Link prefetch href={`/wiki/${e.path}`} className={row}>
                      <span className="w-12 shrink-0 text-muted-foreground tabular-nums">
                        {dayOf(e.happenedOn)}
                      </span>
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="truncate">{e.title}</span>
                        {e.summary && (
                          <span className="truncate text-muted-foreground">
                            {e.summary}
                          </span>
                        )}
                      </span>
                    </Link>
                  </li>
                ))}
            </ul>
          </section>
        ))}
      </div>
    </PortalShell>
  )
}
