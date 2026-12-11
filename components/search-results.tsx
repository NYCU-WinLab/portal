import Link from "next/link"

import { SectionHeader } from "@/components/page-header"
import { Badge } from "@/components/ui/badge"
import { Markdown } from "@/components/markdown"
import type { SearchResult } from "@/app/search/actions"
import { categoryLabel } from "@/lib/wiki/pages"

const row =
  "flex min-h-14 flex-col justify-center gap-1 border-b border-border py-3 transition-colors duration-state hover:text-muted-foreground"

/** A wiki hit's link: the page, at the section of its first hit. */
export const wikiHref = (hit: SearchResult["wiki"][number]) =>
  `/wiki/${hit.path}${hit.section ? `#${hit.section.slug}` : ""}`

// The grouped results of /search: the same groups, in the same order, as
// the Ctrl K palette.
export function SearchResults({ result }: { result: SearchResult }) {
  return (
    <div className="flex flex-col gap-12">
      {result.actions.length > 0 && (
        <section className="flex flex-col gap-2">
          <SectionHeader title="動作" />
          <ul className="stagger-rise">
            {result.actions.map((a) => (
              <li key={a.href + a.title}>
                <Link href={a.href} className={row}>
                  {a.title}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      {result.wiki.length > 0 && (
        <section className="flex flex-col gap-2">
          <SectionHeader title="Wiki" />
          <ul className="stagger-rise">
            {result.wiki.map((hit) => (
              <li key={hit.path}>
                <Link href={wikiHref(hit)} className={row}>
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{hit.title}</span>
                    {hit.section && (
                      <span className="text-muted-foreground">
                        › {hit.section.title}
                      </span>
                    )}
                    {hit.stale && <Badge variant="warning">待驗證</Badge>}
                  </span>
                  <span className="text-muted-foreground">
                    <Markdown inline>{hit.snippet}</Markdown>
                  </span>
                  <span className="text-muted-foreground">
                    {categoryLabel(hit.category)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      {result.pages.length > 0 && (
        <section className="flex flex-col gap-2">
          <SectionHeader title="頁面" />
          <ul className="stagger-rise">
            {result.pages.map((p) => (
              <li key={p.kind + p.title}>
                <Link href={p.href} className={row}>
                  <span className="flex items-center gap-2">
                    <Badge variant="outline">{p.kind}</Badge>
                    {p.title}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      <PhotoPreview />
    </div>
  )
}

/** Stand-in for the photo group until the album moves into the portal. */
export function PhotoPreview() {
  return (
    <section className="flex flex-col gap-2 opacity-60">
      <SectionHeader
        title="照片"
        actions={<Badge variant="muted">相簿上線後</Badge>}
      />
      <ul className="grid grid-cols-3 gap-2 sm:grid-cols-6">
        {Array.from({ length: 6 }, (_, i) => (
          <li
            key={i}
            aria-hidden
            className="aspect-square rounded-control bg-muted"
          />
        ))}
      </ul>
    </section>
  )
}
