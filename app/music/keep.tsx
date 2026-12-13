"use client"

import { ListMusicIcon, LockIcon, PlusIcon, UsersIcon } from "lucide-react"
import { useRouter } from "next/navigation"
import * as React from "react"
import { toast } from "sonner"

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
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import type { listPlaylists } from "@/lib/actions/music-playlists"

import { keep, newPlaylist, playlists } from "./actions"
import { ok } from "./ok"

type Choice = Awaited<ReturnType<typeof listPlaylists.run>>["playlists"][number]

/** The member's playlists, read when a menu opens. */
export function useChoices() {
  const [choices, setChoices] = React.useState<Choice[] | null>(null)
  const load = React.useCallback(async () => {
    const result = await playlists({})
    if (ok(result)) setChoices(result.data!.playlists)
  }, [])
  return { choices, load }
}

/** Menu items: each playlist, then a new-playlist item. */
export function KeepItems({
  videoId,
  choices,
  onNew,
}: {
  videoId: string
  choices: Choice[] | null
  onNew: () => void
}) {
  return (
    <>
      {choices === null && (
        <DropdownMenuItem disabled>讀取歌單中…</DropdownMenuItem>
      )}
      {choices?.map((choice) => (
        <DropdownMenuItem
          key={choice.id}
          onClick={async () => {
            const result = await keep({ playlistId: choice.id, videoId })
            if (!ok(result)) return
            toast.success(
              result.data!.added
                ? `加進 ${choice.title}`
                : `已經在 ${choice.title}`
            )
          }}
        >
          {choice.title}
        </DropdownMenuItem>
      ))}
      {!!choices?.length && <DropdownMenuSeparator />}
      <DropdownMenuItem onClick={onNew}>
        <PlusIcon />
        新歌單
      </DropdownMenuItem>
    </>
  )
}

/** Names a new playlist, public or private; with videoId it starts with
 * that song. */
export function NewPlaylistDialog({
  open,
  onOpenChange,
  videoId,
  trigger,
}: {
  open?: boolean
  onOpenChange?: (open: boolean) => void
  videoId?: string
  trigger?: React.ReactElement
}) {
  const router = useRouter()
  const [visibility, setVisibility] = React.useState<"private" | "public">(
    "private"
  )
  return (
    <FormDialog
      trigger={trigger}
      open={open}
      onOpenChange={(next) => {
        if (!next) setVisibility("private")
        onOpenChange?.(next)
      }}
      title="新歌單"
      submitLabel="建立"
      onSubmit={async (data) => {
        const result = await newPlaylist({
          title: String(data.get("title") ?? ""),
          videoIds: videoId ? [videoId] : [],
          visibility,
        })
        if (!ok(result)) throw new Error(result.error)
        toast.success(`建立 ${result.data!.title}`)
        if (!videoId) router.push(`/music/playlists/${result.data!.playlistId}`)
      }}
    >
      <FormField label="名稱" required>
        <Input name="title" maxLength={100} autoFocus />
      </FormField>
      <Tabs
        value={visibility}
        onValueChange={(value) => setVisibility(value as typeof visibility)}
      >
        <TabsList aria-label="誰看得到" className="w-full">
          <TabsTrigger value="private">
            <LockIcon />
            私人
          </TabsTrigger>
          <TabsTrigger value="public">
            <UsersIcon />
            公開
          </TabsTrigger>
        </TabsList>
      </Tabs>
    </FormDialog>
  )
}

/** An icon button that adds one song to a playlist of the member's. */
export function KeepButton({ videoId }: { videoId: string }) {
  const { choices, load } = useChoices()
  const [naming, setNaming] = React.useState(false)
  return (
    <>
      <DropdownMenu onOpenChange={(open) => open && void load()}>
        <DropdownMenuTrigger
          render={<Button variant="ghost" size="icon" aria-label="加進歌單" />}
        >
          <ListMusicIcon />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <KeepItems
            videoId={videoId}
            choices={choices}
            onNew={() => setNaming(true)}
          />
        </DropdownMenuContent>
      </DropdownMenu>
      <NewPlaylistDialog
        open={naming}
        onOpenChange={setNaming}
        videoId={videoId}
      />
    </>
  )
}
