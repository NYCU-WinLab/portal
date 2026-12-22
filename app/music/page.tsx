import { PortalShell } from "@/components/portal-shell"
import { runAction } from "@/lib/actions/define"
import {
  listActivity,
  listLikedSongs,
  listPlayed,
  listQueue,
  nowPlaying,
} from "@/lib/actions/music"
import { musicHome } from "@/lib/actions/music-home"
import { listPlaylists } from "@/lib/actions/music-playlists"
import { requireActor } from "@/lib/auth/session"

import { Activity } from "./activity"
import { AddSongs } from "./add-songs"
import { musicPage, sections } from "./nav"
import { PlayedList } from "./played"
import { AutoplayAlone } from "./player-dock"
import { Queue } from "./queue"
import { Shelves } from "./shelves"

export const dynamic = "force-dynamic"

// The whole of music on one page: search and rows to browse, with the queue
// in a column of its own that stays in view (on a phone it comes right after
// the search). Each expand button opens its list in place.
export default async function MusicPage({
  searchParams,
}: {
  searchParams: Promise<{ open?: string | string[] }>
}) {
  const actor = await requireActor("/music")
  const [{ open }, home, queue, playing, liked, lists, played, activity] =
    await Promise.all([
      searchParams,
      runAction(musicHome, actor, {}),
      runAction(listQueue, actor, {}),
      runAction(nowPlaying, actor, {}),
      runAction(listLikedSongs, actor, { limit: 500 }),
      runAction(listPlaylists, actor, {}),
      runAction(listPlayed, actor, { limit: 50 }),
      runAction(listActivity, actor, { limit: 20 }),
    ])
  const opened = sections.find((section) => section === open)
  return (
    <PortalShell page={musicPage} layout="wide">
      <div className="flex flex-col gap-12 lg:pr-104">
        <AddSongs />
        {/* From lg on, a column at the window's right edge, under the top
            corners and ending at the player like the page itself. */}
        <aside className="lg:fixed lg:top-0 lg:right-0 lg:bottom-(--dock,0px) lg:w-96 lg:overflow-y-auto lg:overscroll-contain lg:px-4 lg:pt-24 lg:pb-4">
          <Queue items={queue.items} opened={opened === "queue"} />
          {!playing.current && (
            <div className="-mr-2 -ml-3">
              <AutoplayAlone
                snapshot={{ playing, upcoming: queue.items, played: [] }}
              />
            </div>
          )}
        </aside>
        <Shelves
          home={home}
          liked={liked.songs.map(({ track }) => track)}
          playlists={lists.playlists}
          shared={lists.shared}
          played={played.items}
          playedList={<PlayedList items={played.items} />}
          opened={opened}
        />
        <Activity activities={activity.activities} />
      </div>
    </PortalShell>
  )
}
