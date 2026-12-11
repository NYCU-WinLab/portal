import { Badge } from "@/components/ui/badge"
import Link from "next/link"

import { EmptyState } from "@/components/empty-state"
import { PageHeader, SectionHeader } from "@/components/page-header"
import { PortalShell } from "@/components/portal-shell"
import { runAction } from "@/lib/actions/define"
import { listMusicPlaylists } from "@/lib/actions/music"
import { requireActor } from "@/lib/auth/session"

import { musicNav, musicPage } from "../nav"
import { CreatePlaylist } from "./playlist-forms"

export const dynamic = "force-dynamic"

type Playlist = Awaited<
  ReturnType<typeof listMusicPlaylists.run>
>["playlists"][number]

export default async function Playlists() {
  const actor = await requireActor("/music/playlists")
  const [mine, shared] = await Promise.all([
    runAction(listMusicPlaylists, actor, { scope: "mine" }),
    runAction(listMusicPlaylists, actor, { scope: "public" }),
  ])
  return (
    <PortalShell page={musicPage} nav={musicNav}>
      <div className="flex flex-col gap-12">
        <PageHeader title="歌單" actions={<CreatePlaylist />} />
        <section aria-label="我的歌單" className="flex flex-col gap-4">
          <SectionHeader title="我的歌單" />
          {mine.playlists.length ? (
            <List playlists={mine.playlists} mine />
          ) : (
            <EmptyState noun="歌單" />
          )}
        </section>
        <section aria-label="公開歌單" className="flex flex-col gap-4">
          <SectionHeader title="大家的公開歌單" />
          {shared.playlists.length ? (
            <List playlists={shared.playlists} />
          ) : (
            <EmptyState noun="公開歌單" />
          )}
        </section>
      </div>
    </PortalShell>
  )
}

function List({ playlists, mine }: { playlists: Playlist[]; mine?: boolean }) {
  return (
    <ul className="flex flex-col">
      {playlists.map((playlist) => (
        <li key={playlist.id} className="border-b border-border">
          <Link
            href={`/music/playlists/${playlist.id}`}
            prefetch
            className="flex items-center gap-4 py-3"
          >
            <div className="flex min-w-0 flex-1 flex-col">
              <span className="truncate">{playlist.name}</span>
              <span className="truncate text-muted-foreground">
                {mine
                  ? `${playlist.count} 首`
                  : `${playlist.owner}，${playlist.count} 首`}
              </span>
            </div>
            {mine && (
              <Badge
                variant={playlist.visibility === "public" ? "success" : "muted"}
              >
                {playlist.visibility === "public" ? "公開" : "私人"}
              </Badge>
            )}
          </Link>
        </li>
      ))}
    </ul>
  )
}
