"use client"

import { EllipsisIcon, ListPlusIcon, XIcon } from "lucide-react"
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

import { dropPlaylist, queueList, rename, unkeep } from "../../actions"
import { ok } from "../../ok"

/** Queue the whole playlist first; rename and delete sit under the more menu. */
export function PlaylistActions({
  playlistId,
  title,
  count,
}: {
  playlistId: string
  title: string
  count: number
}) {
  const router = useRouter()
  const [pending, setPending] = React.useState(false)
  const [dialog, setDialog] = React.useState<"rename" | "delete" | null>(null)
  return (
    <>
      <Button
        disabled={pending || !count}
        onClick={async () => {
          setPending(true)
          const result = await queueList({ playlistId })
          setPending(false)
          if (ok(result)) toast.success(`加入 ${result.data!.added} 首`)
        }}
      >
        <ListPlusIcon />
        {pending ? "加入中…" : "整張加入佇列"}
      </Button>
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
          <DropdownMenuItem onClick={() => setDialog("delete")}>
            刪除
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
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
          router.push("/music/playlists")
        }}
      />
    </>
  )
}

/** Takes one song out of the playlist. */
export function RemoveSong({
  playlistId,
  videoId,
}: {
  playlistId: string
  videoId: string
}) {
  const [pending, setPending] = React.useState(false)
  return (
    <Button
      variant="ghost"
      size="icon"
      className="size-10"
      aria-label="移出歌單"
      disabled={pending}
      onClick={async () => {
        setPending(true)
        const result = await unkeep({ playlistId, videoId })
        setPending(false)
        if (ok(result)) toast.success("已移出歌單")
      }}
    >
      <XIcon />
    </Button>
  )
}
