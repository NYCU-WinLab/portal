import Link from "next/link"
import { notFound } from "next/navigation"

import { ExpandRow } from "@/components/expand-row"
import { Markdown } from "@/components/markdown"
import { PageHeader } from "@/components/page-header"
import { PortalShell } from "@/components/portal-shell"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Refusal, runAction } from "@/lib/actions/define"
import { getWikiPage } from "@/lib/actions/wiki"
import { requireActor } from "@/lib/auth/session"
import { categoryLabel, type Heading } from "@/lib/wiki/pages"

import { Editor } from "../editor"
import { wikiPage } from "../nav"
import { VerifyButton } from "../verify-button"

export const dynamic = "force-dynamic"

const day = (date: Date | string) =>
  new Date(date).toLocaleDateString("zh-TW", {
    timeZone: "Asia/Taipei",
    year: "numeric",
    month: "numeric",
    day: "numeric",
  })

function OutlineLinks({ outline }: { outline: Heading[] }) {
  return (
    <ul className="flex flex-col gap-2">
      {outline
        .filter((h) => h.level <= 3)
        .map((h) => (
          <li key={h.slug} className={h.level === 3 ? "pl-4" : undefined}>
            <a
              href={`#${h.slug}`}
              className="text-muted-foreground transition-colors duration-state hover:text-foreground"
            >
              {h.text}
            </a>
          </li>
        ))}
    </ul>
  )
}

// One wiki page: who owns it, when it was last checked, where its facts
// come from, then the text. ?edit opens the editor; ?toc=side puts the
// outline in the left margin on a wide screen (a layout to compare).
export default async function WikiPage({
  params,
  searchParams,
}: PageProps<"/wiki/[...path]">) {
  const path = (await params).path.map(decodeURIComponent).join("/")
  const query = await searchParams
  const actor = await requireActor(`/wiki/${path}`)
  const page = await runAction(getWikiPage, actor, { path }).catch((e) => {
    if (e instanceof Refusal) notFound()
    throw e
  })

  if ("edit" in query)
    return (
      <PortalShell page={wikiPage}>
        <div className="flex flex-col gap-12">
          <PageHeader title={`編輯：${page.title}`} />
          <Editor page={page} />
        </div>
      </PortalShell>
    )

  const side = query.toc === "side"
  const toc = page.outline.filter((h) => h.level <= 3)
  return (
    <PortalShell page={wikiPage}>
      {side && toc.length > 2 && (
        <nav
          aria-label="本頁段落"
          className="fixed top-24 left-4 hidden w-44 xl:block"
        >
          <OutlineLinks outline={toc} />
        </nav>
      )}
      <article className="flex flex-col gap-8">
        <PageHeader
          title={page.title}
          actions={
            <Button
              variant="outline"
              nativeButton={false}
              render={<Link href={`/wiki/${page.path}?edit`} />}
            >
              編輯
            </Button>
          }
        />
        <div className="flex flex-col gap-3">
          {page.stale && (
            <div className="flex flex-wrap items-center gap-3">
              <Badge variant="warning">
                {page.verifiedAt
                  ? `${day(page.verifiedAt)} 後沒人驗證過`
                  : "還沒有人驗證過"}
              </Badge>
              <VerifyButton path={page.path} />
            </div>
          )}
          <p className="flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground">
            <span>{categoryLabel(page.category)}</span>
            <span>負責人 {page.owner ?? "未指定"}</span>
            {!page.stale && page.verifiedAt && (
              <span>驗證於 {day(page.verifiedAt)}</span>
            )}
            <span>更新於 {day(page.updatedAt)}</span>
            <span>第 {page.revision} 版</span>
          </p>
          {page.sources.length > 0 && (
            <p className="flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground">
              <span>來源</span>
              {page.sources.map((s) => (
                <a
                  key={s}
                  href={s}
                  target="_blank"
                  rel="noreferrer"
                  className="underline underline-offset-4 hover:text-foreground"
                >
                  {s.replace(/^https?:\/\/(www\.)?/, "").slice(0, 40)}
                </a>
              ))}
            </p>
          )}
        </div>
        {page.summary && <p>{page.summary}</p>}
        {!side && toc.length > 2 && (
          <ul>
            <ExpandRow summary={<span className="font-medium">本頁段落</span>}>
              <OutlineLinks outline={toc} />
            </ExpandRow>
          </ul>
        )}
        <Markdown headingIds>{page.body}</Markdown>
      </article>
    </PortalShell>
  )
}
