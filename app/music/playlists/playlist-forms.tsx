"use client"

import {
  ArrowDownIcon,
  ArrowUpIcon,
  ArrowUpToLineIcon,
  EllipsisIcon,
  ListPlusIcon,
  ShuffleIcon,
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
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"

import {
  createPlaylist,
  deletePlaylist,
  moveInPlaylist,
  queuePlaylist,
  removeFromPlaylist,
  updatePlaylist,
} from "../actions"
import { ok } from "../ok"

/** A switch with its label on one row, sent with the form as "on". */
function SwitchRow({
  name,
  label,
  defaultChecked,
}: {
  name: string
  label: string
  defaultChecked?: boolean
}) {
  const id = React.useId()
  return (
    <div className="flex items-center justify-between gap-4">
      <Label htmlFor={id}>{label}</Label>
      <Switch id={id} name={name} defaultChecked={defaultChecked} />
    </div>
  )
}

/** 建立歌單: a name, public or not, and whether to start from the liked
 * songs. Opens the new playlist once made. */
export function CreatePlaylist() {
  const router = useRouter()
  return (
    <FormDialog
      trigger={<Button>建立歌單</Button>}
      title="建立歌單"
      submitLabel="建立"
      onSubmit={async (data) => {
        const result = await createPlaylist({
          name: data.get("name"),
          visibility: data.get("public") ? "public" : "private",
          fromLiked: Boolean(data.get("fromLiked")),
        })
        if (!ok(result)) throw new Error(result.error)
        router.push(`/music/playlists/${result.data!.playlistId}`)
      }}
    >
      <FormField label="名稱" required>
        <Input name="name" maxLength={60} autoComplete="off" />
      </FormField>
      <SwitchRow name="public" label="公開給大家" />
      <SwitchRow name="fromLiked" label="放入我的愛心歌曲" />
    </FormDialog>
  )
}

/** Play the whole playlist into the lab queue, in order or shuffled. */
export function QueuePlaylist({ playlistId }: { playlistId: string }) {
  const [pending, setPending] = React.useState(false)
  const queue = async (shuffle: boolean) => {
    setPending(true)
    const result = await queuePlaylist({ playlistId, shuffle })
    setPending(false)
    if (ok(result)) toast.success(`加入 ${result.data!.added} 首`)
  }
  return (
    <>
      <Button disabled={pending} onClick={() => queue(false)}>
        <ListPlusIcon />
        全部加入佇列
      </Button>
      <Button variant="outline" disabled={pending} onClick={() => queue(true)}>
        <ShuffleIcon />
        隨機加入
      </Button>
    </>
  )
}

/** The owner's menu for the playlist itself: rename, public or private,
 * delete. */
export function PlaylistMenu({
  playlistId,
  name,
  visibility,
}: {
  playlistId: string
  name: string
  visibility: "private" | "public"
}) {
  const router = useRouter()
  const [renaming, setRenaming] = React.useState(false)
  const [deleting, setDeleting] = React.useState(false)
  const isPublic = visibility === "public"
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={<Button variant="ghost" size="icon" aria-label="歌單設定" />}
        >
          <EllipsisIcon />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onClick={() => setRenaming(true)}>
            改名
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={async () => {
              const result = await updatePlaylist({
                playlistId,
                visibility: isPublic ? "private" : "public",
              })
              if (ok(result))
                toast.success(isPublic ? "改成私人歌單" : "公開給大家")
            }}
          >
            {isPublic ? "改成私人" : "公開給大家"}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => setDeleting(true)}>
            刪除歌單
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <FormDialog
        open={renaming}
        onOpenChange={setRenaming}
        title="歌單改名"
        submitLabel="儲存"
        onSubmit={async (data) => {
          const result = await updatePlaylist({
            playlistId,
            name: data.get("name"),
          })
          if (!ok(result)) throw new Error(result.error)
        }}
      >
        <FormField label="名稱" required>
          <Input
            name="name"
            defaultValue={name}
            maxLength={60}
            autoComplete="off"
          />
        </FormField>
      </FormDialog>
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={`刪除歌單〈${name}〉？`}
        confirmLabel="刪除"
        onConfirm={async () => {
          const result = await deletePlaylist({ playlistId })
          if (!ok(result)) throw new Error(result.error)
          router.push("/music/playlists")
        }}
      />
    </>
  )
}

/** The owner's menu for one song: move it or take it out. order is the
 * playlist's video ids in order. */
export function SongMenu({
  playlistId,
  videoId,
  order,
}: {
  playlistId: string
  videoId: string
  order: string[]
}) {
  const at = order.indexOf(videoId)
  const move = async (before: string | undefined) =>
    ok(await moveInPlaylist({ playlistId, videoId, before }))
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<Button variant="ghost" size="icon" aria-label="更多" />}
      >
        <EllipsisIcon />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem disabled={at <= 0} onClick={() => move(order[0])}>
          <ArrowUpToLineIcon />
          移到最前面
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={at <= 0}
          onClick={() => move(order[at - 1])}
        >
          <ArrowUpIcon />
          上移
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={at >= order.length - 1}
          onClick={() => move(order[at + 2])}
        >
          <ArrowDownIcon />
          下移
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onClick={async () =>
            ok(await removeFromPlaylist({ playlistId, videoId }))
          }
        >
          移出歌單
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
