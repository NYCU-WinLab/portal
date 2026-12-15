import { runAction } from "@/lib/actions/define"
import { nowPlaying } from "@/lib/actions/music"
import { requireActor } from "@/lib/auth/session"

import { PlayerBar } from "./player-bar"

export const dynamic = "force-dynamic"

// The player bar floats at the bottom of every music page; it mounts once
// here and follows the pages' live refresh.
export default async function MusicLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const actor = await requireActor("/music")
  const playing = await runAction(nowPlaying, actor, {})
  return (
    <>
      {children}
      <PlayerBar playing={playing} />
    </>
  )
}
