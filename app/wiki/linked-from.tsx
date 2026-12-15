import Link from "next/link"

import { CategoryName } from "@/components/category-name"
import { SectionHeader } from "@/components/page-header"

type Linking = {
  path: string
  category: string
  title: string
  happenedOn: string | null
}
type Category = { slug: string; title: string; emoji: string }
type Photo = { page: string; url: string; stored: boolean }

const day = (date: string) =>
  new Date(date).toLocaleDateString("zh-TW", {
    timeZone: "Asia/Taipei",
    year: "numeric",
    month: "numeric",
    day: "numeric",
  })

const row =
  "flex min-h-12 items-center gap-3 border-b border-border transition-colors duration-state hover:text-muted-foreground"

// Below a page's text: the pages that link to it, newest story first, and
// the pictures on them. On a person's page this is their story.
export function LinkedFrom({
  categories,
  pages,
  photos,
}: {
  categories: Category[]
  pages: Linking[]
  photos: Photo[]
}) {
  if (!pages.length) return null
  const stored = photos.filter((p) => p.stored)
  const albums = photos.filter((p) => !p.stored)
  return (
    <section className="flex flex-col gap-6 border-t border-border pt-8">
      <div className="flex flex-col gap-2">
        <SectionHeader title="連到這頁" />
        <ul>
          {pages.map((p) => (
            <li key={p.path}>
              <Link prefetch href={`/wiki/${p.path}`} className={row}>
                <span className="w-36 shrink-0 text-muted-foreground tabular-nums">
                  {p.happenedOn ? (
                    day(p.happenedOn)
                  ) : (
                    <CategoryName
                      category={
                        categories.find((c) => c.slug === p.category) ?? {
                          title: p.category,
                          emoji: "",
                        }
                      }
                    />
                  )}
                </span>
                <span className="min-w-0 flex-1 truncate">{p.title}</span>
              </Link>
            </li>
          ))}
        </ul>
      </div>
      {photos.length > 0 && (
        <div className="flex flex-col gap-2">
          <SectionHeader title="照片" />
          {stored.length > 0 && (
            <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4">
              {stored.map((p) => (
                <li key={`${p.page}${p.url}`}>
                  <Link prefetch href={`/wiki/${p.page}`}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={p.url}
                      alt=""
                      loading="lazy"
                      className="aspect-square w-full rounded-control object-cover"
                    />
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {albums.map((p) => (
            <a
              key={`${p.page}${p.url}`}
              href={p.url}
              target="_blank"
              rel="noreferrer"
              className={row}
            >
              <span className="min-w-0 flex-1 truncate">
                相簿 {p.url.replace(/^https:\/\//, "")}
              </span>
            </a>
          ))}
        </div>
      )}
    </section>
  )
}
