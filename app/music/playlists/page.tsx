import { PlusIcon } from "lucide-react"

import { EmptyState } from "@/components/empty-state"
import { PageHeader } from "@/components/page-header"
import { PortalShell } from "@/components/portal-shell"
import { Button } from "@/components/ui/button"
import { runAction } from "@/lib/actions/define"
import { listPlaylists } from "@/lib/actions/music-playlists"
import { requireActor } from "@/lib/auth/session"

import { NewPlaylistDialog } from "../keep"
import { musicNav, musicPage } from "../nav"
import { PlaylistCard } from "../shelves"

export const dynamic = "force-dynamic"

export default async function Playlists() {
  const actor = await requireActor("/music/playlists")
  const { playlists } = await runAction(listPlaylists, actor, {})
  return (
    <PortalShell page={musicPage} nav={musicNav}>
      <div className="flex flex-col gap-8">
        <PageHeader
          title="我的歌單"
          actions={
            <NewPlaylistDialog
              trigger={
                <Button>
                  <PlusIcon />
                  新歌單
                </Button>
              }
            />
          }
        />
        {playlists.length ? (
          <div className="flex flex-wrap gap-4">
            {playlists.map((playlist) => (
              <PlaylistCard key={playlist.id} playlist={playlist} />
            ))}
          </div>
        ) : (
          <EmptyState
            noun="歌單"
            action={
              <p className="text-muted-foreground">
                建立歌單，或在歌的選單按加進歌單。
              </p>
            }
          />
        )}
      </div>
    </PortalShell>
  )
}
