import { DownloadIcon } from "lucide-react"
import { notFound, redirect } from "next/navigation"
import { z } from "zod"

import { PageHeader } from "@/components/page-header"
import { PortalShell } from "@/components/portal-shell"
import { SendToChat } from "@/components/send-to-chat"
import { runAction } from "@/lib/actions/define"
import { getFileInfo } from "@/lib/actions/files"
import { requireActor } from "@/lib/auth/session"
import { bytes } from "@/lib/bytes"
import { Refusal } from "@/lib/refusal"

import { cloudPage } from "../../nav"
import { DownloadButton } from "./download-button"
import { Preview } from "./preview"

export const dynamic = "force-dynamic"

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
              <DownloadButton id={id}>
                <DownloadIcon />
                下載
              </DownloadButton>
            </>
          }
        />
        <p className="-mt-6 text-muted-foreground">{bytes(file.size, 1000)}</p>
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
