import Link from "next/link"

import { CategoryName } from "@/components/category-name"
import { NameLine } from "@/components/name-line"

import { SectionHeader } from "@/components/page-header"
import { Badge } from "@/components/ui/badge"
import { Markdown } from "@/components/markdown"
import type { SearchResult } from "@/app/search/actions"
import { markdownText } from "@/lib/markdown-text"

const row =
  "flex min-h-14 flex-col justify-center gap-1 border-b border-border py-3 transition-colors duration-state hover:text-muted-foreground"

const photoRow =
  "flex min-h-14 items-center gap-3 border-b border-border py-2 transition-colors duration-state hover:text-muted-foreground"

/** A photo hit's picture: a face is a circle, a photo a soft square. */
export function PhotoThumb({ hit }: { hit: SearchResult["photos"][number] }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element -- served by /gallery/media behind the session
    <img
      src={hit.thumb}
      alt=""
      loading="lazy"
      className={`size-10 shrink-0 bg-muted object-cover ${hit.kind === "人物" ? "rounded-full" : "rounded-control"}`}
    />
  )
}

/** When a message was sent, short: 12/15 14:03. */
const sentAt = (at: string) =>
  new Date(at).toLocaleString("zh-TW", {
    timeZone: "Asia/Taipei",
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  })

/** A chat message hit: who wrote it where, a piece of it and when. */
export function MessageHit({ hit }: { hit: SearchResult["messages"][number] }) {
  return (
    <>
      <span className="flex w-full min-w-0 items-baseline gap-2">
        <NameLine
          name={hit.author}
          original={hit.author_note}
          className="font-medium"
        />
        <span className="truncate text-muted-foreground">{hit.channel}</span>
        <time
          dateTime={hit.at}
          className="ml-auto shrink-0 text-muted-foreground"
        >
          {sentAt(hit.at)}
        </time>
      </span>
      <span className="line-clamp-2 text-muted-foreground">
        {markdownText(hit.snippet)}
      </span>
    </>
  )
}

/** A cloud file hit: its name, whose and which folder, and the words
 * around the hit in its text. */
export function FileHit({ hit }: { hit: SearchResult["files"][number] }) {
  return (
    <>
      <span className="flex w-full min-w-0 items-baseline gap-2">
        <span className="truncate font-medium">{hit.name}</span>
        <span className="ml-auto shrink-0 truncate text-muted-foreground">
          {hit.folder ? `${hit.owner} › ${hit.folder}` : hit.owner}
        </span>
      </span>
      {hit.excerpt && (
        <span className="line-clamp-2 break-all text-muted-foreground">
          {hit.excerpt}
        </span>
      )}
    </>
  )
}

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
                  </span>
                  <span className="text-muted-foreground">
                    <Markdown inline>{hit.snippet}</Markdown>
                  </span>
                  <span className="text-muted-foreground">
                    <CategoryName
                      category={{
                        title: hit.categoryTitle,
                        emoji: hit.categoryEmoji,
                      }}
                    />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      {result.files.length > 0 && (
        <section className="flex flex-col gap-2">
          <SectionHeader title="雲端" />
          <ul className="stagger-rise">
            {result.files.map((f) => (
              <li key={f.id}>
                <Link href={f.href} className={row}>
                  <FileHit hit={f} />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      {result.messages.length > 0 && (
        <section className="flex flex-col gap-2">
          <SectionHeader title="訊息" />
          <ul className="stagger-rise">
            {result.messages.map((m) => (
              <li key={m.id}>
                <Link href={m.href} className={row}>
                  <MessageHit hit={m} />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      {result.photos.length > 0 && (
        <section className="flex flex-col gap-2">
          <SectionHeader title="相簿" />
          <ul className="stagger-rise">
            {result.photos.map((p) => (
              <li key={p.href}>
                <Link href={p.href} className={photoRow}>
                  <PhotoThumb hit={p} />
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate">{p.title}</span>
                    <span className="truncate text-muted-foreground">
                      {p.detail}
                    </span>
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
    </div>
  )
}
