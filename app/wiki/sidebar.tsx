import Link from "next/link"

import { CategoryName } from "@/components/category-name"
import { cn } from "@/lib/utils"

type Page = { path: string; category: string; title: string }
type Category = { slug: string; title: string; emoji: string }

// Every page of the wiki by category, the category being read open and its
// page marked. The same list folds into a row above the text on a phone.
export function WikiSidebar({
  categories,
  pages,
  current,
}: {
  categories: Category[]
  pages: Page[]
  current: Page
}) {
  return (
    <nav aria-label="Wiki 目錄" className="flex flex-col gap-1">
      {categories.map((c) => {
        const inside = pages.filter((p) => p.category === c.slug)
        if (!inside.length) return null
        return (
          <details
            key={c.slug}
            open={c.slug === current.category}
            className="group"
          >
            <summary className="flex min-h-10 cursor-pointer list-none items-center justify-between gap-2 font-medium">
              <CategoryName category={c} />
              <span className="text-muted-foreground">{inside.length}</span>
            </summary>
            <ul className="flex flex-col border-l border-border pb-2">
              {inside.map((p) => (
                <li key={p.path}>
                  <Link
                    href={`/wiki/${p.path}`}
                    prefetch
                    aria-current={p.path === current.path ? "page" : undefined}
                    className={cn(
                      "-ml-px flex min-h-10 items-center border-l py-1 pl-3 transition-colors duration-state hover:text-foreground",
                      p.path === current.path
                        ? "border-foreground font-medium text-foreground"
                        : "border-transparent text-muted-foreground"
                    )}
                  >
                    {p.title}
                  </Link>
                </li>
              ))}
            </ul>
          </details>
        )
      })}
    </nav>
  )
}
