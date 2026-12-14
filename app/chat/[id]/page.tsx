import Link from "next/link"
import { notFound } from "next/navigation"
import { ZodError } from "zod"

import { PageHeader } from "@/components/page-header"
import { PortalShell } from "@/components/portal-shell"
import { Badge } from "@/components/ui/badge"
import { getChannel, listMessages } from "@/lib/actions/chat"
import { Refusal, runAction } from "@/lib/actions/define"
import { getInboxThread } from "@/lib/actions/inbox"
import { requireActor } from "@/lib/auth/session"

import { when } from "../../inbox/when"
import { TaskControls } from "../../inbox/forms"
import { JoinButton } from "../forms"
import { ChatLive, MarkRead } from "../live"
import { chatNav, chatPage } from "../nav"
import { Composer, MessageActions } from "./composer"

export const dynamic = "force-dynamic"

type Message = Awaited<ReturnType<typeof listMessages.run>>["messages"][number]

function MessageRow({
  m,
  mine,
  channelId,
  thread,
}: {
  m: Message
  mine: boolean
  channelId: string
  thread?: boolean
}) {
  return (
    <li className="group flex flex-col gap-1 border-b border-border py-3">
      <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="font-medium">{m.author?.label ?? "已離開的成員"}</span>
        {m.origin === "agent" && m.author?.kind !== "agent" && (
          <Badge variant="outline">{m.client ?? "agent"}</Badge>
        )}
        <span className="text-muted-foreground tabular-nums">
          {when(new Date(m.at))}
          {m.edited_at && "(已編輯)"}
        </span>
        {mine && !m.deleted && (
          <MessageActions messageId={m.id} body={m.body} />
        )}
      </span>
      {m.thread_title && (
        <span className="font-semibold">{m.thread_title}</span>
      )}
      <p
        className={
          m.deleted
            ? "text-muted-foreground"
            : "max-w-prose break-words whitespace-pre-wrap"
        }
      >
        {m.deleted ? "訊息已刪除" : m.body}
      </p>
      {!thread && (
        <Link
          href={`/chat/${channelId}?thread=${m.id}`}
          scroll={false}
          className="-my-2 self-start py-2 text-muted-foreground hover:text-foreground"
        >
          {m.replies ? `${m.replies.count} 則回覆` : "回覆"}
        </Link>
      )}
    </li>
  )
}

export default async function ChannelPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ thread?: string }>
}) {
  const { id } = await params
  const { thread } = await searchParams
  const actor = await requireActor(`/chat/${id}`)
  const refuse = (error: unknown): never => {
    // Not in it, or no such id: the same answer either way.
    if (error instanceof Refusal || error instanceof ZodError) notFound()
    throw error
  }
  const [channel, main, replies, inboxThread] = await Promise.all([
    runAction(getChannel, actor, { channel_id: id }).catch(refuse),
    runAction(listMessages, actor, { channel_id: id, limit: 100 }).catch(
      refuse
    ),
    thread
      ? runAction(listMessages, actor, {
          channel_id: id,
          thread_root_id: thread,
          limit: 200,
        }).catch(() => null)
      : null,
    // A thread from the inbox may be a task the member is in.
    thread
      ? runAction(getInboxThread, actor, { thread_id: thread }).catch(
          () => null
        )
      : null,
  ])
  const mine = (m: Message) =>
    m.author?.kind === "member" && m.author.id === actor.userId
  const title = channel.kind === "dm" ? channel.name : `# ${channel.name}`
  const lastSeq = main.messages.at(-1)?.seq ?? 0

  return (
    <PortalShell page={chatPage} nav={chatNav}>
      <ChatLive channelId={id} />
      <div className="flex flex-col gap-8">
        <PageHeader
          title={title}
          actions={
            channel.kind !== "dm" && (
              <Link
                href={`/chat/${id}/settings`}
                prefetch
                className="-my-2 py-2 text-muted-foreground hover:text-foreground"
              >
                設定
              </Link>
            )
          }
        />
        {channel.topic && (
          <p className="-mt-4 text-muted-foreground">{channel.topic}</p>
        )}
        <div
          className={replies ? "grid gap-8 lg:grid-cols-5" : "flex flex-col"}
        >
          <section
            className={
              replies
                ? "hidden min-w-0 flex-col gap-6 lg:col-span-3 lg:flex"
                : "flex flex-col gap-6"
            }
          >
            {main.messages.length === 0 ? (
              <p className="text-muted-foreground">還沒有訊息</p>
            ) : (
              <ol className="flex flex-col">
                {main.messages.map((m) => (
                  <MessageRow key={m.id} m={m} mine={mine(m)} channelId={id} />
                ))}
              </ol>
            )}
            {channel.archived ? (
              <p className="text-muted-foreground">頻道已封存</p>
            ) : !replies && (channel.joined || channel.kind === "public") ? (
              <Composer channelId={id} canTitle />
            ) : null}
            {!channel.joined && channel.kind === "public" && (
              <JoinButton channelId={id} />
            )}
          </section>
          {replies && (
            <section className="flex min-w-0 flex-col gap-6 lg:col-span-2 lg:border-l lg:border-border lg:pl-8">
              <div className="flex items-center justify-between gap-4">
                <h2 className="font-semibold">串</h2>
                <Link
                  href={`/chat/${id}`}
                  scroll={false}
                  className="-my-2 py-2 text-muted-foreground hover:text-foreground"
                >
                  關閉
                </Link>
              </div>
              {inboxThread?.task && (
                <TaskControls
                  threadId={inboxThread.id}
                  status={inboxThread.task.status}
                  dueOn={inboxThread.task.due_on}
                />
              )}
              <ol className="flex flex-col">
                {replies.messages.map((m) => (
                  <MessageRow
                    key={m.id}
                    m={m}
                    mine={mine(m)}
                    channelId={id}
                    thread
                  />
                ))}
              </ol>
              {!channel.archived && (
                <Composer channelId={id} threadRootId={thread} />
              )}
              {channel.joined && (
                <MarkRead
                  channelId={id}
                  seq={replies.messages.at(-1)?.seq ?? 0}
                  threadRootId={thread}
                />
              )}
            </section>
          )}
        </div>
        {channel.joined && <MarkRead channelId={id} seq={lastSeq} />}
      </div>
    </PortalShell>
  )
}
