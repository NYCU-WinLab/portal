import { FileIcon, FolderIcon } from "lucide-react"
import Link from "next/link"

import { EmptyState } from "@/components/empty-state"
import { PageHeader } from "@/components/page-header"
import { PortalShell } from "@/components/portal-shell"
import { Button } from "@/components/ui/button"
import { listCloudFiles } from "@/lib/actions/cloud"
import { errorMessage, runAction } from "@/lib/actions/define"
import { requireActor } from "@/lib/auth/session"
import { LINK_FAILURES } from "@/lib/nextcloud"

import { cloudPage } from "./nav"
import { UnlinkButton } from "./unlink-button"

export const dynamic = "force-dynamic"

const folderHref = (path: string) =>
  path === "/" ? "/cloud" : `/cloud?path=${encodeURIComponent(path)}`

const when = new Intl.DateTimeFormat("zh-TW", {
  timeZone: "Asia/Taipei",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
})

/** 12 B, 240 KB, 3.2 MB, 1.5 GB. */
function bytes(size: number) {
  if (size < 1024) return `${size} B`
  const units = ["KB", "MB", "GB", "TB"]
  let value = size / 1024
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  return `${value < 10 ? value.toFixed(1).replace(/\.0$/, "") : Math.round(value)} ${units[unit]}`
}

/** The folders from the top down to path, each with its own link. */
function crumbs(path: string) {
  const parts = path.split("/").filter(Boolean)
  return [
    { name: "我的檔案", path: "/" },
    ...parts.map((name, i) => ({
      name,
      path: `/${parts.slice(0, i + 1).join("/")}`,
    })),
  ]
}

export default async function CloudPage({
  searchParams,
}: {
  searchParams: Promise<{ path?: string; error?: string }>
}) {
  const actor = await requireActor("/cloud")
  const { path = "/", error } = await searchParams
  const result = await runAction(listCloudFiles, actor, { path }).catch(
    (failure: unknown) => ({ failure: errorMessage(failure) })
  )
  const linkError =
    error &&
    (Object.hasOwn(LINK_FAILURES, error)
      ? LINK_FAILURES[error as keyof typeof LINK_FAILURES]
      : LINK_FAILURES.failed)

  if ("failure" in result || !result.linked) {
    const failure = "failure" in result ? result.failure : null
    const configured = "failure" in result || result.configured
    return (
      <PortalShell page={cloudPage}>
        <div className="flex flex-col gap-12">
          <PageHeader title="雲端檔案" />
          {(linkError || failure) && (
            <p className="text-destructive">{linkError ?? failure}</p>
          )}
          {"failure" in result && result.failure !== "還沒有連結 Nextcloud" ? (
            <div>
              <Button variant="outline" render={<Link href="/cloud" />}>
                回到我的檔案
              </Button>
            </div>
          ) : configured ? (
            <div className="flex flex-col items-start gap-6">
              <p className="text-muted-foreground">
                連結你的 Nextcloud 帳號，就能在這裡瀏覽和下載你的檔案
              </p>
              <Button render={<a href="/cloud/connect" />}>
                連結 Nextcloud
              </Button>
            </div>
          ) : (
            <p className="text-muted-foreground">Nextcloud 連結還沒設定</p>
          )}
        </div>
      </PortalShell>
    )
  }

  const trail = crumbs(result.path)
  return (
    <PortalShell page={cloudPage}>
      <div className="flex flex-col gap-12">
        <PageHeader title="雲端檔案" actions={<UnlinkButton />} />
        {linkError && <p className="text-destructive">{linkError}</p>}
        <div className="flex flex-col gap-6">
          <nav aria-label="路徑" className="flex flex-wrap items-center gap-1">
            {trail.map((crumb, i) => (
              <span key={crumb.path} className="flex items-center gap-1">
                {i > 0 && <span className="text-muted-foreground">/</span>}
                {i === trail.length - 1 ? (
                  <span aria-current="page" className="font-medium">
                    {crumb.name}
                  </span>
                ) : (
                  <Link
                    href={folderHref(crumb.path)}
                    className="text-muted-foreground hover:text-foreground"
                  >
                    {crumb.name}
                  </Link>
                )}
              </span>
            ))}
          </nav>
          {result.entries.length === 0 ? (
            <EmptyState noun="檔案" />
          ) : (
            <ul className="flex flex-col border-t">
              {result.entries.map((entry) => {
                const Icon = entry.folder ? FolderIcon : FileIcon
                const body = (
                  <>
                    <Icon className="size-4 shrink-0 text-muted-foreground" />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate">{entry.name}</span>
                      <span className="text-muted-foreground tabular-nums sm:hidden">
                        {[
                          entry.folder ? null : bytes(entry.size),
                          when.format(new Date(entry.modified)),
                        ]
                          .filter(Boolean)
                          .join("，")}
                      </span>
                    </span>
                    <span className="hidden w-20 shrink-0 text-right text-muted-foreground tabular-nums sm:block">
                      {entry.folder ? "" : bytes(entry.size)}
                    </span>
                    <span className="hidden w-36 shrink-0 text-right text-muted-foreground tabular-nums md:block">
                      {when.format(new Date(entry.modified))}
                    </span>
                  </>
                )
                const row =
                  "flex min-h-12 items-center gap-4 border-b py-2 hover:bg-muted/50"
                return (
                  <li key={entry.path}>
                    {entry.folder ? (
                      <Link href={folderHref(entry.path)} className={row}>
                        {body}
                      </Link>
                    ) : (
                      <a
                        href={`/cloud/download?path=${encodeURIComponent(entry.path)}`}
                        download={entry.name}
                        className={row}
                      >
                        {body}
                      </a>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      </div>
    </PortalShell>
  )
}
