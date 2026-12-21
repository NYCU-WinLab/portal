import Link from "next/link"

import { ChatPane } from "@/components/chat-layout"
import { EmptyState } from "@/components/empty-state"
import { FileList, FileRow } from "@/components/file-list"
import { runAction } from "@/lib/actions/define"
import { listFileEvents } from "@/lib/actions/files-events"
import { requireActor } from "@/lib/auth/session"

import { Path } from "../path"
import { when } from "../rows"
import { CloudScreen } from "../screen"

export const dynamic = "force-dynamic"

const labels: Record<string, string> = {
  upload: "上傳",
  download: "下載",
  share: "分享",
  unshare: "取消分享",
  link_open: "開啟連結",
  move: "移動",
  delete: "刪除",
  restore: "復原",
}

export default async function ActivityPage({
  searchParams,
}: {
  searchParams: Promise<{ cursor?: string }>
}) {
  const actor = await requireActor("/cloud/activity")
  const { cursor } = await searchParams
  const valid = cursor && !Number.isNaN(Date.parse(cursor)) ? cursor : undefined
  const { events, next_cursor } = await runAction(listFileEvents, actor, {
    cursor: valid ? new Date(valid).toISOString() : undefined,
  })
  return (
    <CloudScreen actor={actor} place="activity">
      <ChatPane
        title={<Path trail={[{ name: "動態", href: "/cloud/activity" }]} />}
      >
        <div className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1 pt-2 pb-edge">
          {events.length === 0 ? (
            <EmptyState noun="動態" />
          ) : (
            <FileList>
              {events.map((e) => (
                <FileRow
                  key={e.id}
                  name={e.node_name}
                  by={`${e.own ? "你" : (e.actor_name ?? "匿名")}${labels[e.kind] ?? e.kind}`}
                  size={e.detail ?? undefined}
                  time={when(e.at)}
                />
              ))}
            </FileList>
          )}
          {next_cursor && (
            <Link
              href={`/cloud/activity?cursor=${encodeURIComponent(next_cursor)}`}
              className="block py-4 text-center text-muted-foreground"
            >
              更早的動態
            </Link>
          )}
        </div>
      </ChatPane>
    </CloudScreen>
  )
}
