import { DownloadIcon, ExternalLinkIcon } from "lucide-react"
import { notFound, redirect } from "next/navigation"
import { z } from "zod"

import { PageHeader } from "@/components/page-header"
import { PortalShell } from "@/components/portal-shell"
import { SendToChat } from "@/components/send-to-chat"
import { Button } from "@/components/ui/button"
import { runAction } from "@/lib/actions/define"
import { getFileInfo } from "@/lib/actions/files"
import { requireActor } from "@/lib/auth/session"
import { bytes } from "@/lib/bytes"
import { Refusal } from "@/lib/refusal"
import { services } from "@/lib/services"

import { cloudPage } from "../../nav"
import { DownloadButton } from "./download-button"
import { Preview } from "./preview"

export const dynamic = "force-dynamic"

/** Why search does not find a file by its words, when it does not. */
const unsearchable: Record<string, string> = {
  no_text: "掃描檔，搜不到內文",
  too_large: "檔案太大，搜不到內文",
  timeout: "搜不到內文",
  failed: "搜不到內文",
}

/** Where a document opens to be read together: viewer imports it by its
 * cloud id (the member links the cloud there once). */
const viewer = services.find((s) => s.key === "viewer")?.href
const inViewer = (name: string) =>
  viewer && /\.(pdf|docx|pptx)$/i.test(name) ? viewer : null

// One file of the lab's cloud, where its card in chat leads.
export default async function FilePage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = await params
  const actor = await requireActor(`/cloud/file/${id}`)
  const file = await runAction(getFileInfo, actor, { id }).catch((error) => {
    if (error instanceof Refusal || error instanceof z.ZodError) notFound()
    throw error
  })
  if (file.kind === "folder") redirect(`/cloud/${id}`)
  return (
    <PortalShell
      page={cloudPage}
      trail={[{ label: file.name, href: `/cloud/file/${id}`, tip: file.name }]}
    >
      <div className="flex flex-col gap-8">
        <PageHeader
          title={<span className="break-words">{file.name}</span>}
          actions={
            <>
              <SendToChat card={{ kind: "file", id }} />
              {inViewer(file.name) && (
                <Button
                  variant="outline"
                  render={
                    <a
                      href={`${inViewer(file.name)}/import/cloud?${new URLSearchParams({ id })}`}
                    />
                  }
                >
                  <ExternalLinkIcon />
                  <span className="max-sm:sr-only">在 Viewer 打開</span>
                </Button>
              )}
              <DownloadButton id={id}>
                <DownloadIcon />
                下載
              </DownloadButton>
            </>
          }
        />
        <p className="-mt-6 flex flex-wrap gap-x-4 text-muted-foreground">
          <span>{bytes(file.size, 1000)}</span>
          {file.text && unsearchable[file.text] && (
            <span>{unsearchable[file.text]}</span>
          )}
        </p>
        {file.preview && (
          <Preview
            kind={file.preview}
            src={`/cloud/file/${id}/raw`}
            name={file.name}
          />
        )}
      </div>
    </PortalShell>
  )
}
