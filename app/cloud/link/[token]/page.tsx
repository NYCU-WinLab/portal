import type { Metadata } from "next"
import { notFound } from "next/navigation"

import { EmptyState } from "@/components/empty-state"
import { FileList, FileRow } from "@/components/file-list"
import { PageHeader } from "@/components/page-header"
import { PortalShell } from "@/components/portal-shell"
import { Button } from "@/components/ui/button"
import { openLink } from "@/lib/actions/files-share"
import { bytes } from "@/lib/bytes"
import { filesConfigured } from "@/lib/files"
import { Refusal } from "@/lib/refusal"

import { row } from "../../rows"

export const dynamic = "force-dynamic"
// The address is the key: no search engine keeps it, and no other site is
// told it.
export const metadata: Metadata = {
  title: "分享的檔案",
  robots: { index: false, follow: false },
  referrer: "same-origin",
}

// What a share link shows, to anyone who has it.
export default async function LinkPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>
  searchParams: Promise<{ in?: string }>
}) {
  const [{ token }, { in: inside }] = await Promise.all([params, searchParams])
  let found
  try {
    found = filesConfigured() && (await openLink(token, inside))
  } catch (error) {
    if (!(error instanceof Refusal)) throw error
    return (
      <PortalShell layout="spotlight">
        <div className="flex flex-col items-center gap-6 text-center">
          <PageHeader title="分享的檔案" />
          <p className="text-muted-foreground">{error.message}</p>
        </div>
      </PortalShell>
    )
  }
  if (!found) notFound()
  const { node, trail, entries } = found
  const base = `/cloud/link/${token}`
  const get = (id: string) => `${base}/download?in=${id}`
  const shown = bytes(node.size)

  if (node.kind === "file")
    return (
      <PortalShell layout="spotlight">
        <div className="flex flex-col items-center gap-6 text-center">
          <PageHeader title={node.name} />
          <p className="text-muted-foreground tabular-nums">{shown}</p>
          <Button render={<a href={get(node.id)} />}>下載</Button>
        </div>
      </PortalShell>
    )
  const up = trail.at(-2)
  return (
    <PortalShell>
      <div className="flex flex-col gap-8">
        <PageHeader
          title={node.name}
          actions={
            up && (
              <Button
                variant="outline"
                render={<a href={`${base}?in=${up.id}`} />}
              >
                回到{up.name}
              </Button>
            )
          }
        />
        {entries.length === 0 ? (
          <EmptyState noun="檔案" />
        ) : (
          <FileList>
            {entries.map((e) => {
              const r = row(e)
              return (
                <FileRow
                  key={r.id}
                  name={r.name}
                  folder={r.kind === "folder"}
                  size={r.size}
                  time={r.time}
                  href={r.kind === "folder" ? `${base}?in=${r.id}` : get(r.id)}
                  prefetch={false}
                />
              )
            })}
          </FileList>
        )}
      </div>
    </PortalShell>
  )
}
