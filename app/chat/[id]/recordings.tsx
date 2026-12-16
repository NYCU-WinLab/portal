import { Markdown } from "@/components/markdown"
import { Button } from "@/components/ui/button"

import { RefreshUntilReady } from "./refresh-until-ready"

type Found = {
  recordings: {
    id: string
    ended_at: string
    video: string | null
    transcript: string | null
    summary: string | null
  }[]
}

/** A transcript is made within this long, or not at all (nobody spoke). */
const READY_MS = 45 * 60_000

const time = new Intl.DateTimeFormat("zh-TW", {
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
  timeZone: "Asia/Taipei",
})

/** A recorded call: each recording's video, summary and transcript. */
export function Recordings({ found }: { found: Found | "failed" }) {
  if (found === "failed")
    return <p className="text-muted-foreground">錄影讀不到，等一下再試</p>
  const { recordings } = found
  const last = recordings.at(-1)
  const waiting =
    !last ||
    (!last.transcript &&
      new Date().getTime() - new Date(last.ended_at).getTime() < READY_MS)
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-10 overflow-y-auto pb-edge">
      {waiting && <RefreshUntilReady />}
      {!last && <p className="text-muted-foreground">錄影存檔中</p>}
      {recordings.map((r) => (
        <section key={r.id} className="flex flex-col gap-4">
          {recordings.length > 1 && (
            <h3 className="font-semibold">
              {time.format(new Date(r.ended_at))} 結束
            </h3>
          )}
          {r.video && (
            <video
              src={r.video}
              controls
              playsInline
              preload="metadata"
              aria-label="通話錄影"
              className="aspect-video w-full rounded-menu bg-muted"
            />
          )}
          {r.summary ? (
            <Markdown>{r.summary}</Markdown>
          ) : (
            <p className="text-muted-foreground">
              {waiting ? "摘要整理中" : "沒有摘要"}
            </p>
          )}
          {r.transcript && (
            <Button
              variant="outline"
              className="self-start"
              render={<a href={r.transcript} target="_blank" rel="noopener" />}
              nativeButton={false}
            >
              逐字稿
            </Button>
          )}
        </section>
      ))}
    </div>
  )
}
