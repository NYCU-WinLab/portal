import { notFound } from "next/navigation"
import { z } from "zod"

import { EmptyState } from "@/components/empty-state"
import { PageHeader } from "@/components/page-header"
import { PortalShell } from "@/components/portal-shell"
import { Badge } from "@/components/ui/badge"
import { Refusal, runAction } from "@/lib/actions/define"
import { getMusicPlaylist } from "@/lib/actions/music"
import { requireActor } from "@/lib/auth/session"

import { AddButtons } from "../../add-songs"
import { LikeButton } from "../../like-button"
import { Cover, length } from "../../song"
import { musicNav, musicPage } from "../../nav"
import { PlaylistMenu, QueuePlaylist, SongMenu } from "../playlist-forms"
import { SearchIntoPlaylist } from "../search-into-playlist"

export const dynamic = "force-dynamic"

export default async function PlaylistPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = await params
  const actor = await requireActor(`/music/playlists/${id}`)
  // Someone else's private playlist, a deleted one or a bad id all read as
  // missing.
  const found = await runAction(getMusicPlaylist, actor, {
    playlistId: id,
  }).catch((error) => {
    if (error instanceof Refusal || error instanceof z.ZodError) return null
    throw error
  })
  if (!found) notFound()
  const { playlist, songs } = found
  const order = songs.map(({ track }) => track.videoId)
  return (
    <PortalShell page={musicPage} nav={musicNav}>
      <div className="flex flex-col gap-8">
        <PageHeader
          title={playlist.name}
          actions={
            playlist.mine && (
              <PlaylistMenu
                playlistId={playlist.id}
                name={playlist.name}
                visibility={playlist.visibility}
              />
            )
          }
        />
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-muted-foreground">
            {playlist.mine ? "我的歌單" : `${playlist.owner ?? "有人"} 的歌單`}
            ，{songs.length} 首
          </span>
          {playlist.mine && (
            <Badge
              variant={playlist.visibility === "public" ? "success" : "muted"}
            >
              {playlist.visibility === "public" ? "公開" : "私人"}
            </Badge>
          )}
        </div>
        {playlist.mine && (
          <SearchIntoPlaylist playlistId={playlist.id} has={order} />
        )}
        {songs.length > 0 && (
          <div className="flex flex-wrap gap-3">
            <QueuePlaylist playlistId={playlist.id} />
          </div>
        )}
        {songs.length ? (
          <ol className="flex flex-col">
            {songs.map(({ track, liked }) => (
              <li
                key={track.videoId}
                className="flex items-center gap-4 border-b border-border py-3"
              >
                <Cover src={track.thumbnail} className="size-12" />
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate">{track.title}</span>
                  <span className="truncate text-muted-foreground">
                    {[track.artist, length(track.durationS)]
                      .filter(Boolean)
                      .join("，")}
                  </span>
                </div>
                <LikeButton videoId={track.videoId} liked={liked} />
                <AddButtons videoId={track.videoId} />
                {playlist.mine && (
                  <SongMenu
                    playlistId={playlist.id}
                    videoId={track.videoId}
                    order={order}
                  />
                )}
              </li>
            ))}
          </ol>
        ) : (
          <EmptyState
            noun="歌"
            action={
              playlist.mine && (
                <p className="text-muted-foreground">
                  用上面的搜尋框找歌，或在點歌的搜尋結果、佇列、播過和愛心歌曲按歌單圖示，就能把歌加進來。
                </p>
              )
            }
          />
        )}
      </div>
    </PortalShell>
  )
}
