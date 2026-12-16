import Link from "next/link"
import { Suspense } from "react"

import { PageHeader } from "@/components/page-header"
import { PortalShell } from "@/components/portal-shell"
import { Button } from "@/components/ui/button"
import { type Actor, errorMessage, runAction } from "@/lib/actions/define"
import { listCloudFiles } from "@/lib/actions/cloud"
import { requireActor } from "@/lib/auth/session"
import { LINK_FAILURES } from "@/lib/nextcloud"

import { CloudBrowser, CloudSkeleton } from "./browser"
import { cloudPage, nextcloudPage } from "../nav"
import { UnlinkButton } from "./unlink-button"

export const dynamic = "force-dynamic"

export default async function CloudPage({
  searchParams,
}: {
  searchParams: Promise<{ path?: string; error?: string }>
}) {
  const actor = await requireActor("/cloud/nextcloud")
  const { path = "/", error } = await searchParams
  const linkError =
    error &&
    (Object.hasOwn(LINK_FAILURES, error)
      ? LINK_FAILURES[error as keyof typeof LINK_FAILURES]
      : LINK_FAILURES.failed)

  // The header and skeleton rows go out at once; the rows stream in when
  // Nextcloud answers.
  return (
    <PortalShell page={cloudPage} trail={[nextcloudPage]}>
      <Suspense
        fallback={
          <div className="flex flex-col gap-12">
            <PageHeader title="雲端檔案" />
            <CloudSkeleton path={path} />
          </div>
        }
      >
        <CloudFiles actor={actor} path={path} linkError={linkError} />
      </Suspense>
    </PortalShell>
  )
}

async function CloudFiles({
  actor,
  path,
  linkError,
}: {
  actor: Actor
  path: string
  linkError?: string
}) {
  const result = await runAction(listCloudFiles, actor, { path }).catch(
    (failure: unknown) => ({ failure: errorMessage(failure) })
  )

  if ("failure" in result || !result.linked) {
    const failure = "failure" in result ? result.failure : null
    const configured = "failure" in result || result.configured
    return (
      <div className="flex flex-col gap-12">
        <PageHeader title="雲端檔案" />
        {(linkError || failure) && (
          <p className="text-destructive">{linkError ?? failure}</p>
        )}
        {"failure" in result && result.failure !== "還沒有連結 Nextcloud" ? (
          <div>
            <Button variant="outline" render={<Link href="/cloud/nextcloud" />}>
              回到我的檔案
            </Button>
          </div>
        ) : configured ? (
          <div>
            <Button
              render={
                // eslint-disable-next-line @next/next/no-html-link-for-pages -- a route handler, not the [id] page
                <a href="/cloud/connect" />
              }
            >
              連結 Nextcloud
            </Button>
          </div>
        ) : (
          <p className="text-muted-foreground">Nextcloud 連結還沒設定</p>
        )}
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-12">
      <PageHeader title="雲端檔案" actions={<UnlinkButton />} />
      {linkError && <p className="text-destructive">{linkError}</p>}
      <CloudBrowser
        member={actor.userId}
        path={result.path}
        entries={result.entries}
      />
    </div>
  )
}
