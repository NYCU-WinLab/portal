import { notFound } from "next/navigation"
import { ZodError } from "zod"

import { PageHeader } from "@/components/page-header"
import { PortalShell } from "@/components/portal-shell"
import { getAnnouncement } from "@/lib/actions/bulletin"
import { Refusal, runAction } from "@/lib/actions/define"
import { requireActor } from "@/lib/auth/session"

import { MarkNoticeRead } from "../../forms"
import { inboxPage } from "../../nav"
import { when } from "../../when"

export const dynamic = "force-dynamic"

export default async function AnnouncementPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = await params
  const actor = await requireActor(`/inbox/announcements/${id}`)
  const post = await runAction(getAnnouncement, actor, { id }).catch(
    (error: unknown) => {
      if (error instanceof Refusal || error instanceof ZodError) notFound()
      throw error
    }
  )
  return (
    <PortalShell page={inboxPage}>
      <div className="flex flex-col gap-8">
        <PageHeader title={post.title} />
        <p className="text-muted-foreground">
          {post.author ?? "已離開的成員"}，{when(new Date(post.created_at))}
        </p>
        <p className="whitespace-pre-wrap">{post.content}</p>
        <MarkNoticeRead id={id} />
      </div>
    </PortalShell>
  )
}
