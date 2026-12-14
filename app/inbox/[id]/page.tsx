import { notFound, redirect } from "next/navigation"
import { ZodError } from "zod"

import { Badge } from "@/components/ui/badge"
import { PageHeader } from "@/components/page-header"
import { PortalShell } from "@/components/portal-shell"
import { Refusal, runAction } from "@/lib/actions/define"
import { getChannel } from "@/lib/actions/chat"
import { getInboxThread } from "@/lib/actions/inbox"
import { requireActor } from "@/lib/auth/session"

import { MarkRead, ReplyForm, TaskControls, ThreadActions } from "../forms"
import { inboxPage } from "../nav"
import { when } from "../when"

export const dynamic = "force-dynamic"

export default async function ThreadPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = await params
  const actor = await requireActor(`/inbox/${id}`)
  const thread = await runAction(getInboxThread, actor, {
    thread_id: id,
  }).catch((error: unknown) => {
    // Not in the thread, or no such id: the same answer either way.
    if (error instanceof Refusal || error instanceof ZodError) notFound()
    throw error
  })
  // A thread opens in its chat channel; only someone added to it who is
  // not in that channel (a later assignee in a dm) reads it here.
  const inChannel = await runAction(getChannel, actor, {
    channel_id: thread.channel_id,
  }).then(
    () => true,
    () => false
  )
  if (inChannel) redirect(`/chat/${thread.channel_id}?thread=${id}`)
  const others = thread.participants.filter((p) => p.id !== actor.userId)

  return (
    <PortalShell page={inboxPage}>
      <div className="flex flex-col gap-8">
        <PageHeader
          title={thread.subject}
          actions={<ThreadActions threadId={id} archived={thread.archived} />}
        />
        <p className="text-muted-foreground">
          {others.map((p) => p.name).join("、")}
        </p>
        {thread.task && (
          <TaskControls
            threadId={id}
            status={thread.task.status}
            dueOn={thread.task.due_on}
          />
        )}
        <ol className="flex flex-col">
          {thread.posts.map((post) => (
            <li
              key={post.id}
              className="flex flex-col gap-2 border-b border-border py-4"
            >
              <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="font-medium">
                  {post.author?.name ?? "已離開的成員"}
                </span>
                {post.origin === "agent" && (
                  <Badge variant="outline">{post.client ?? "agent"}</Badge>
                )}
                <span className="ml-auto text-muted-foreground tabular-nums">
                  {when(post.at)}
                </span>
              </span>
              <p className="whitespace-pre-wrap">{post.body}</p>
            </li>
          ))}
        </ol>
        <ReplyForm threadId={id} />
        <MarkRead threadId={id} lastPost={thread.posts.at(-1)?.id ?? ""} />
      </div>
    </PortalShell>
  )
}
