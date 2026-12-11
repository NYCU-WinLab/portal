"use client"

import { ListMusicIcon } from "lucide-react"
import Link from "next/link"
import * as React from "react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import type { listMusicPlaylists } from "@/lib/actions/music"

import { addToPlaylist, myPlaylists } from "./actions"
import { ok } from "./ok"

type Playlist = Awaited<
  ReturnType<typeof listMusicPlaylists.run>
>["playlists"][number]

/** Puts one song into one of the member's own playlists. The list loads
 * when the menu opens, so a page of songs asks for it once per click, not
 * once per row. */
export function AddToPlaylist({ videoId }: { videoId: string }) {
  const [playlists, setPlaylists] = React.useState<Playlist[] | null>(null)
  return (
    <DropdownMenu
      onOpenChange={async (open) => {
        if (!open) return
        const result = await myPlaylists()
        if (ok(result)) setPlaylists(result.data!.playlists)
      }}
    >
      <DropdownMenuTrigger
        render={<Button variant="ghost" size="icon" aria-label="加進歌單" />}
      >
        <ListMusicIcon />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuGroup>
          <DropdownMenuLabel>加進歌單</DropdownMenuLabel>
          {playlists === null && (
            <DropdownMenuItem disabled>載入中…</DropdownMenuItem>
          )}
          {playlists?.map((playlist) => (
            <DropdownMenuItem
              key={playlist.id}
              onClick={async () => {
                const result = await addToPlaylist({
                  playlistId: playlist.id,
                  videoId,
                })
                if (!ok(result)) return
                toast.success(
                  result.data!.added
                    ? `加進〈${playlist.name}〉`
                    : `已經在〈${playlist.name}〉裡`
                )
              }}
            >
              <span className="truncate">{playlist.name}</span>
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem render={<Link href="/music/playlists" />}>
          {playlists?.length === 0 ? "建立第一份歌單" : "管理歌單"}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
