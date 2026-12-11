import Link from "next/link"
import { notFound } from "next/navigation"

import { ExpandRow } from "@/components/expand-row"
import { Markdown } from "@/components/markdown"
import { PageHeader } from "@/components/page-header"
import { PortalShell } from "@/components/portal-shell"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Refusal, runAction } from "@/lib/actions/define"
import { getWikiPage, listWikiPages } from "@/lib/actions/wiki"
import { requireActor } from "@/lib/auth/session"
import { categoryLabel } from "@/lib/wiki/pages"

import { Editor } from "../editor"
import { wikiPage } from "../nav"
import { WikiSidebar } from "../sidebar"
import { Toc } from "../toc"
import { VerifyButton } from "../verify-button"

export const dynamic = "force-dynamic"

const day = (date: Date | string) =>
  new Date(date).toLocaleDateString("zh-TW", {
    timeZone: "Asia/Taipei",
    year: "numeric",
    month: "numeric",
    day: "numeric",
  })

// One wiki page: who owns it, when it was last checked, where its facts
// come from, then the text. Three columns on a wide screen, as on most
// documentation sites: every page by category on the left, the text in the
// middle, this page's sections on the right. On a phone both side columns
// fold into rows above the text. ?edit opens the editor.
export default async function WikiPage({
  params,
  searchParams,
}: PageProps<"/wiki/[...path]">) {
  const path = (await params).path.map(decodeURIComponent).join("/")
  const query = await searchParams
  const actor = await requireActor(`/wiki/${path}`)
  const [page, pages] = await Promise.all([
    runAction(getWikiPage, actor, { path }).catch((e) => {
      if (e instanceof Refusal) notFound()
      throw e
    }),
    runAction(listWikiPages, actor, {}),
  ])

  if ("edit" in query)
    return (
      <PortalShell page={wikiPage}>
        <div className="flex flex-col gap-12">
          <PageHeader title={`編輯：${page.title}`} />
          <Editor page={page} />
        </div>
      </PortalShell>
    )

  const toc = page.outline.filter((h) => h.level <= 3)
  return (
    <PortalShell page={wikiPage} layout="wide">
      <div className="mx-auto flex max-w-7xl justify-between gap-12">
        <aside className="sticky top-24 hidden max-h-screen w-56 shrink-0 self-start overflow-y-auto pb-24 lg:block">
          <WikiSidebar pages={pages} current={page} />
        </aside>
        <article className="flex max-w-prose min-w-0 flex-1 flex-col gap-8 px-2">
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
            <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-muted-foreground">
              <span>{categoryLabel(page.category)}</span>
              {page.sensitive && <Badge variant="outline">含帳密</Badge>}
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
          <ul className="xl:hidden">
            <ExpandRow
              className="lg:hidden"
              summary={<span className="font-medium">Wiki 目錄</span>}
            >
              <WikiSidebar pages={pages} current={page} />
            </ExpandRow>
            {toc.length > 1 && (
              <ExpandRow
                summary={<span className="font-medium">本頁段落</span>}
              >
                <Toc outline={toc} />
              </ExpandRow>
            )}
          </ul>
          <Markdown headingIds>{page.body}</Markdown>
        </article>
        <aside className="sticky top-24 hidden max-h-screen w-48 shrink-0 self-start overflow-y-auto pb-24 xl:block">
          {toc.length > 1 && (
            <nav aria-label="本頁段落" className="flex flex-col gap-3">
              <span className="font-medium">本頁段落</span>
              <Toc outline={toc} />
            </nav>
          )}
        </aside>
      </div>
    </PortalShell>
  )
}
