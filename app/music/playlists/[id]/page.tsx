import { notFound } from "next/navigation"
import { z } from "zod"

import { EmptyState } from "@/components/empty-state"
import { PageHeader } from "@/components/page-header"
import { PortalShell } from "@/components/portal-shell"
import { runAction } from "@/lib/actions/define"
import { getPlaylistSongs } from "@/lib/actions/music-playlists"
import { Refusal } from "@/lib/refusal"
import { requireActor } from "@/lib/auth/session"

import { AddButtons } from "../../add-songs"
import { LikeButton } from "../../like-button"
import { musicPage } from "../../nav"
import { Cover, length } from "../../song"
import { MoveSong, PlaylistActions, RemoveSong } from "./playlist-actions"
import { SearchIntoPlaylist } from "./search-into-playlist"

export const dynamic = "force-dynamic"

export default async function PlaylistPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = await params
  const actor = await requireActor(`/music/playlists/${id}`)
  const found = await runAction(getPlaylistSongs, actor, {
    playlistId: id,
  }).catch((error) => {
    if (error instanceof Refusal || error instanceof z.ZodError) return null
    throw error
  })
  if (!found) notFound()
  const { playlist, songs } = found
  return (
    <PortalShell
      page={musicPage}
      trail={[
        {
          label: "歌單",
          href: `/music/playlists/${playlist.id}`,
          tip: playlist.title,
        },
      ]}
      layout="wide"
    >
      <div className="flex flex-col gap-8">
        <PageHeader
          title={playlist.title}
          actions={
            <PlaylistActions
              playlistId={playlist.id}
              title={playlist.title}
              count={songs.length}
              mine={playlist.mine}
              visibility={playlist.visibility}
            />
          }
        />
        {(!playlist.mine || playlist.visibility === "public") && (
          <p className="-mt-6 text-muted-foreground">
            {playlist.mine ? "公開" : `${playlist.owner} 建立`}
          </p>
        )}
        {playlist.mine && (
          <SearchIntoPlaylist
            playlistId={playlist.id}
            has={songs.map(({ track }) => track.videoId)}
          />
        )}
        {songs.length ? (
          <ol className="flex flex-col">
            {songs.map(({ track, liked }, i) => (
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
                  <>
                    <MoveSong
                      playlistId={playlist.id}
                      videoId={track.videoId}
                      up={songs[i - 1]?.track.videoId ?? null}
                      down={
                        i === songs.length - 1
                          ? null
                          : (songs[i + 2]?.track.videoId ?? "end")
                      }
                    />
                    <RemoveSong
                      playlistId={playlist.id}
                      videoId={track.videoId}
                    />
                  </>
                )}
              </li>
            ))}
          </ol>
        ) : (
          <EmptyState
            noun="歌"
            action={
              <p className="text-muted-foreground">
                用上面的搜尋，或在任何一首歌的選單按加進歌單。
              </p>
            }
          />
        )}
      </div>
    </PortalShell>
  )
}
