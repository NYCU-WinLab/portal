import { PortalShell } from "@/components/portal-shell"
import { runAction } from "@/lib/actions/define"
import { musicHome } from "@/lib/actions/music-home"
import { requireActor } from "@/lib/auth/session"

import { AddSongs } from "./add-songs"
import { Shelves } from "./shelves"
import { musicNav, musicPage } from "./nav"

export const dynamic = "force-dynamic"

export default async function MusicPage() {
  const actor = await requireActor("/music")
  const home = await runAction(musicHome, actor, {})
  return (
    <PortalShell page={musicPage} nav={musicNav} layout="wide">
      <div className="flex flex-col gap-12">
        <AddSongs />
        <Shelves home={home} />
      </div>
    </PortalShell>
  )
}
