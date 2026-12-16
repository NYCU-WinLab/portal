"use client"

import {
  ArrowDownIcon,
  ArrowUpIcon,
  EllipsisIcon,
  ListPlusIcon,
  ShuffleIcon,
  XIcon,
} from "lucide-react"
import { useRouter } from "next/navigation"
import * as React from "react"
import { toast } from "sonner"

import { ConfirmDialog } from "@/components/confirm-dialog"
import { FormDialog, FormField } from "@/components/form-dialog"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"

import {
  dropPlaylist,
  moveSong,
  queueList,
  rename,
  share,
  unkeep,
} from "../../actions"
import { ok } from "../../ok"

/** Queue the whole playlist first, in order or shuffled; the owner's rename,
 * sharing and delete sit under the more menu. */
export function PlaylistActions({
  playlistId,
  title,
  count,
  mine,
  visibility,
}: {
  playlistId: string
  title: string
  count: number
  mine: boolean
  visibility: "private" | "public"
}) {
  const router = useRouter()
  const [pending, setPending] = React.useState<"order" | "shuffle" | null>(null)
  const [dialog, setDialog] = React.useState<"rename" | "delete" | null>(null)
  async function queue(shuffle: boolean) {
    setPending(shuffle ? "shuffle" : "order")
    const result = await queueList({ playlistId, shuffle })
    setPending(null)
    if (ok(result)) toast.success(`加入 ${result.data!.added} 首`)
  }
  return (
    <>
      <Button disabled={!!pending || !count} onClick={() => queue(false)}>
        <ListPlusIcon />
        {pending === "order" ? "加入中…" : "整張加入佇列"}
      </Button>
      <Button
        variant="outline"
        size="icon"
        className="size-10"
        aria-label="隨機加入佇列"
        title="隨機加入佇列"
        disabled={!!pending || !count}
        onClick={() => queue(true)}
      >
        <ShuffleIcon />
      </Button>
      {mine && (
        <DropdownMenu>
          <DropdownMenuTrigger
            render={<Button variant="ghost" size="icon" aria-label="更多" />}
          >
            <EllipsisIcon />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={() => setDialog("rename")}>
              改名
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={async () => {
                const next = visibility === "public" ? "private" : "public"
                const result = await share({ playlistId, visibility: next })
                if (ok(result))
                  toast.success(next === "public" ? "已公開" : "已設為私人")
              }}
            >
              {visibility === "public" ? "設為私人" : "設為公開"}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => setDialog("delete")}>
              刪除
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      <FormDialog
        open={dialog === "rename"}
        onOpenChange={(open) => setDialog(open ? "rename" : null)}
        title="歌單改名"
        submitLabel="儲存"
        onSubmit={async (data) => {
          const result = await rename({
            playlistId,
            title: String(data.get("title") ?? ""),
          })
          if (!ok(result)) throw new Error(result.error)
        }}
      >
        <FormField label="名稱" required>
          <Input name="title" defaultValue={title} maxLength={100} />
        </FormField>
      </FormDialog>
      <ConfirmDialog
        open={dialog === "delete"}
        onOpenChange={(open) => setDialog(open ? "delete" : null)}
        title={`刪除 ${title}？`}
        confirmLabel="刪除"
        variant="destructive"
        onConfirm={async () => {
          const result = await dropPlaylist({ playlistId })
          if (!ok(result)) throw new Error(result.error)
          router.push("/music?open=playlists#playlists")
        }}
      />
    </>
  )
}

/** The owner's items in a song's menu: move it a step up or down, or take it
 * out. Up names the song it lands in front of when moving up; down is where
 * moving down lands, "end" for the end; null hides the item. */
export function SongItems({
  playlistId,
  videoId,
  up,
  down,
}: {
  playlistId: string
  videoId: string
  /** The song to land in front of when moving up; null when first. */
  up: string | null
  /** Where moving down lands: in front of this song, "end", or null when
   * last. */
  down: string | null
}) {
  return (
    <>
      {up && (
        <DropdownMenuItem
          onClick={async () =>
            ok(await moveSong({ playlistId, videoId, before: up }))
          }
        >
          <ArrowUpIcon />
          上移
        </DropdownMenuItem>
      )}
      {down && (
        <DropdownMenuItem
          onClick={async () =>
            ok(
              await moveSong({
                playlistId,
                videoId,
                before: down === "end" ? undefined : down,
              })
            )
          }
        >
          <ArrowDownIcon />
          下移
        </DropdownMenuItem>
      )}
      <DropdownMenuItem
        onClick={async () => {
          if (ok(await unkeep({ playlistId, videoId })))
            toast.success("已移出歌單")
        }}
      >
        <XIcon />
        移出歌單
      </DropdownMenuItem>
    </>
  )
}
