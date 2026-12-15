import { PortalShell } from "@/components/portal-shell"
import { runAction } from "@/lib/actions/define"
import { listQueue, nowPlaying } from "@/lib/actions/music"
import { musicHome } from "@/lib/actions/music-home"
import { requireActor } from "@/lib/auth/session"

import { AddSongs } from "./add-songs"
import { NowPlaying } from "./now-playing"
import { Shelves } from "./shelves"
import { musicNav, musicPage } from "./nav"

export const dynamic = "force-dynamic"

export default async function MusicPage() {
  const actor = await requireActor("/music")
  const [playing, queue, home] = await Promise.all([
    runAction(nowPlaying, actor, {}),
    runAction(listQueue, actor, {}),
    runAction(musicHome, actor, {}),
  ])
  return (
    <PortalShell page={musicPage} nav={musicNav} layout="wide">
      <div className="flex flex-col gap-12">
        <NowPlaying playing={playing} upcoming={queue.items} />
        <AddSongs />
        <Shelves home={home} />
      </div>
    </PortalShell>
  )
}
